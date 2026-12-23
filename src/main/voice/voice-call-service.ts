import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import {
  MOSS_REALTIME_API_BASE_URL,
  MOSS_REALTIME_MODEL,
  type VoiceCallEndReason,
  type VoiceCallRecord,
  type VoiceCallResumeGrantResult,
  type VoiceCallServerEvent,
  type VoiceCallStartResult,
  type VoiceCallClientEventInput,
  type VoiceThreadHistory,
  type VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import {
  resolveEffectiveRealtimeVoiceConfig,
  type RealtimeVoiceSettings
} from '../../shared/realtime-voice/voice-settings'
import type { MossGrantBroker } from './moss-grant-broker'
import { MossRealtimeError } from './moss-realtime-port'
import { VoiceCallError } from './voice-call-error'
import { handleVoiceClientEvent } from './voice-call-events'
import { requestCallEnd, scheduleCapCheck } from './voice-call-lifecycle'
import { runtimeFor, type VoiceCallRuntimeContext } from './voice-call-runtime-state'
import {
  deleteVoiceBotRecords,
  deleteVoiceThreadRecords,
  readVoiceThread
} from './voice-call-service-thread'
import type { VoiceCallStore } from './voice-call-store'

const DEFAULT_RENDERER_END_GRACE_MS = 10_000

type VoiceCallBroker = Pick<
  MossGrantBroker,
  'hasApiKey' | 'createSessionGrant' | 'createResumeGrant'
>

export type VoiceCallServiceDeps = {
  store: VoiceCallStore
  broker: VoiceCallBroker
  now?: () => number
  platform?: NodeJS.Platform
  apiBaseUrl?: string
  rendererEndGraceMs?: number
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
}

type StartBot = Pick<Bot, 'id' | 'hostId' | 'name' | 'paused' | 'realtimeVoice'>

export class VoiceCallService {
  private readonly store: VoiceCallStore
  private readonly broker: VoiceCallBroker
  private readonly runtime: VoiceCallRuntimeContext
  private readonly platform: NodeJS.Platform
  private readonly apiBaseUrl: string
  private readonly listeners = new Map<string, Set<(event: VoiceCallServerEvent) => void>>()

  constructor(deps: VoiceCallServiceDeps) {
    this.store = deps.store
    this.broker = deps.broker
    this.platform = deps.platform ?? process.platform
    this.apiBaseUrl = (deps.apiBaseUrl ?? MOSS_REALTIME_API_BASE_URL).replace(/\/+$/, '')
    this.runtime = {
      store: deps.store,
      now: deps.now ?? Date.now,
      rendererEndGraceMs: deps.rendererEndGraceMs ?? DEFAULT_RENDERER_END_GRACE_MS,
      runtimes: new Map(),
      emit: (callId, event) => this.emit(callId, event),
      setTimeout: deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms)),
      clearTimeout: deps.clearTimer ?? ((handle) => clearTimeout(handle))
    }
  }

  /** Startup recovery: active rows left by a dead host can never be resumed. */
  recoverOrphanedCalls(): VoiceCallRecord[] {
    return this.store.recoverOrphanedCalls(this.runtime.now())
  }

  subscribe(callId: string, listener: (event: VoiceCallServerEvent) => void): () => void {
    let set = this.listeners.get(callId)
    if (!set) {
      set = new Set()
      this.listeners.set(callId, set)
    }
    set.add(listener)
    return () => {
      const current = this.listeners.get(callId)
      current?.delete(listener)
      if (current?.size === 0) {
        this.listeners.delete(callId)
      }
    }
  }

  getActiveCall(botId: string): VoiceCallRecord | null {
    return this.store.getActiveCallForBot(botId)
  }

  getCall(callId: string): VoiceCallRecord | null {
    return this.store.getCall(callId)
  }

  getTranscript(callId: string): VoiceTranscriptEvent[] {
    return this.store.listTranscriptEvents(callId)
  }

  async startCall(input: {
    bot: StartBot
    settings: RealtimeVoiceSettings | undefined
    createVoiceSession?: () => Promise<string>
  }): Promise<VoiceCallStartResult> {
    if (this.platform !== 'darwin') {
      throw new VoiceCallError('voice_not_macos')
    }
    const effective = resolveEffectiveRealtimeVoiceConfig({
      global: input.settings,
      bot: input.bot
    })
    if (!effective.enabled) {
      throw new VoiceCallError('voice_disabled')
    }
    if (input.bot.paused) {
      throw new VoiceCallError('voice_bot_paused')
    }
    if (!(await this.broker.hasApiKey())) {
      throw new VoiceCallError('voice_key_missing')
    }
    if (this.store.getActiveCallForBot(input.bot.id)) {
      throw new VoiceCallError('voice_call_active')
    }
    const now = this.runtime.now()
    const callId = randomUUID()
    const record: VoiceCallRecord = {
      callId,
      botId: input.bot.id,
      hostId: input.bot.hostId,
      origin: 'macos-desktop',
      voiceSessionId: `voice-call:${callId}`,
      mossSessionId: null,
      state: 'starting',
      caps: effective.caps,
      model: effective.model || MOSS_REALTIME_MODEL,
      startedAt: now,
      updatedAt: now,
      endedAt: null,
      durationMs: 0,
      estimatedCostCny: 0,
      endReason: null,
      lastErrorCode: null
    }
    if (!this.store.createCall(record)) {
      throw new VoiceCallError('voice_call_active')
    }
    let grantResult
    try {
      grantResult = await this.broker.createSessionGrant({
        botId: input.bot.id,
        voiceSessionId: record.voiceSessionId,
        model: record.model
      })
    } catch (error) {
      const code = error instanceof MossRealtimeError ? error.code.slice(0, 128) : 'grant_failed'
      this.store.finishCall(callId, {
        endReason: 'provider_error',
        endedAt: this.runtime.now(),
        durationMs: 0,
        estimatedCostCny: 0,
        lastErrorCode: code
      })
      if (error instanceof MossRealtimeError && error.code === 'moss_api_key_missing') {
        throw new VoiceCallError('voice_key_missing')
      }
      if (error instanceof MossRealtimeError && error.code === 'moss_api_key_unreadable') {
        throw new VoiceCallError('voice_key_unreadable')
      }
      throw new VoiceCallError('voice_grant_failed')
    }
    if (input.createVoiceSession) {
      try {
        const sessionId = await input.createVoiceSession()
        this.store.updateVoiceSessionId(callId, sessionId, this.runtime.now())
      } catch {
        this.store.finishCall(callId, {
          endReason: 'provider_error',
          endedAt: this.runtime.now(),
          durationMs: 0,
          estimatedCostCny: 0,
          lastErrorCode: 'voice_session_failed'
        })
        throw new VoiceCallError('voice_session_failed')
      }
    }
    runtimeFor(this.runtime, callId)
    scheduleCapCheck(this.runtime, callId)
    return {
      call: this.store.getCall(callId) ?? record,
      botName: input.bot.name,
      grant: grantResult.grant,
      model: grantResult.model,
      apiBaseUrl: this.apiBaseUrl
    }
  }

  async endCall(input: {
    callId: string
    reason?: VoiceCallEndReason
  }): Promise<{ ok: true; call: VoiceCallRecord | null }> {
    const call = this.store.getCall(input.callId)
    if (!call) {
      throw new VoiceCallError('voice_call_not_found')
    }
    if (call.endedAt !== null) {
      return { ok: true, call }
    }
    requestCallEnd(this.runtime, input.callId, input.reason ?? 'user_hangup')
    return { ok: true, call: this.store.getCall(input.callId) }
  }

  async createResumeGrant(input: {
    callId: string
    sessionId: string
    controlCredential: string
  }): Promise<VoiceCallResumeGrantResult> {
    const call = this.requireActiveCall(input.callId)
    if (call.mossSessionId !== null && call.mossSessionId !== input.sessionId) {
      throw new VoiceCallError('voice_session_mismatch')
    }
    if (call.mossSessionId === null) {
      this.store.setMossSessionId(call.callId, input.sessionId, this.runtime.now())
    }
    let result
    try {
      result = await this.broker.createResumeGrant({
        mossSessionId: input.sessionId,
        controlCredential: input.controlCredential
      })
    } catch (error) {
      if (error instanceof MossRealtimeError && error.code === 'moss_api_key_missing') {
        throw new VoiceCallError('voice_key_missing')
      }
      if (error instanceof MossRealtimeError && error.code === 'moss_api_key_unreadable') {
        throw new VoiceCallError('voice_key_unreadable')
      }
      throw new VoiceCallError('voice_resume_grant_failed')
    }
    if (this.store.updateCallState(call.callId, 'reconnecting', this.runtime.now())) {
      const updated = this.store.getCall(call.callId)
      if (updated) {
        this.emit(call.callId, { type: 'call', call: updated })
      }
    }
    return {
      grant: result.grant,
      model: call.model,
      expiresAt: result.expiresAt,
      apiBaseUrl: this.apiBaseUrl
    }
  }

  handleEvent(input: VoiceCallClientEventInput): void {
    handleVoiceClientEvent(this.runtime, input)
  }

  readThread(botId: string, voiceSessionId: string): VoiceThreadHistory {
    return readVoiceThread(this.store, botId, voiceSessionId)
  }

  listCallsForBot(botId: string): VoiceCallRecord[] {
    return this.store.listCallsForBot(botId)
  }

  deleteVoiceThread(voiceSessionId: string): Promise<number> {
    return deleteVoiceThreadRecords(
      this.store,
      this.runtime,
      (input) => this.endCall(input),
      voiceSessionId
    )
  }

  deleteCallsForBot(botId: string): Promise<number> {
    return deleteVoiceBotRecords(this.store, this.runtime, (input) => this.endCall(input), botId)
  }

  dispose(): void {
    for (const runtime of this.runtime.runtimes.values()) {
      if (runtime.capTimer) {
        this.runtime.clearTimeout(runtime.capTimer)
      }
      if (runtime.endTimer) {
        this.runtime.clearTimeout(runtime.endTimer)
      }
    }
    this.runtime.runtimes.clear()
    this.listeners.clear()
  }

  private requireActiveCall(callId: string): VoiceCallRecord {
    const call = this.store.getCall(callId)
    if (!call) {
      throw new VoiceCallError('voice_call_not_found')
    }
    if (call.endedAt !== null) {
      throw new VoiceCallError('voice_call_not_active')
    }
    return call
  }

  private emit(callId: string, event: VoiceCallServerEvent): void {
    const listeners = this.listeners.get(callId)
    if (!listeners) {
      return
    }
    for (const listener of listeners) {
      listener(event)
    }
  }
}
