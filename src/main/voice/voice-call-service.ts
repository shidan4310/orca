import {
  MOSS_REALTIME_API_BASE_URL,
  type VoiceCallEndReason,
  type VoiceCallRecord,
  type VoiceCallResumeGrantResult,
  type VoiceCallServerEvent,
  type VoiceCallStartResult,
  type VoiceCallClientEventInput,
  type VoicePendingAction,
  type VoiceThreadHistory,
  type VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { MossGrantBroker } from './moss-grant-broker'
import { MossRealtimeError } from './moss-realtime-port'
import { VoiceActionGate } from './voice-action-gate'
import { VoiceDelegationCoordinator } from './voice-delegation-coordinator'
import {
  VoiceProviderPromptBinding,
  type RespondProviderPromptInput
} from './voice-provider-prompt-binding'
import type { VoiceDelegationDriver } from './voice-delegation-driver-types'
import { createLazyVoiceDelegationDriver } from './voice-delegation-driver-lazy'
import { VoiceCallError } from './voice-call-error'
import { handleVoiceClientEvent } from './voice-call-events'
import { requestCallEnd } from './voice-call-lifecycle'
import { clearAllRuntimeTimers, type VoiceCallRuntimeContext } from './voice-call-runtime-state'
import type { VoiceProviderPrompt } from '../../shared/realtime-voice/voice-provider-prompt'
import {
  deleteServiceVoiceBot,
  deleteServiceVoiceThread,
  readVoiceThread
} from './voice-call-service-thread'
import { startVoiceCall, type StartVoiceCallInput } from './voice-call-service-start'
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
  delegationDriver?: VoiceDelegationDriver
  delegationTimeoutMs?: number
  delegationMaxQueue?: number
}

export class VoiceCallService {
  readonly actionGate: VoiceActionGate
  private readonly delegations: VoiceDelegationCoordinator
  private readonly prompts: VoiceProviderPromptBinding
  private hostRuntime: OrcaRuntimeService | null = null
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
    const now = deps.now ?? Date.now
    const setTimer =
      deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms))
    const clearTimer =
      deps.clearTimer ?? ((handle: ReturnType<typeof setTimeout>) => clearTimeout(handle))
    this.runtime = {
      store: deps.store,
      now,
      rendererEndGraceMs: deps.rendererEndGraceMs ?? DEFAULT_RENDERER_END_GRACE_MS,
      runtimes: new Map(),
      emit: (callId, event) => this.emit(callId, event),
      onCallEnded: (callId) => {
        this.actionGate.expireForCall(callId)
        this.delegations.cancelCall(callId, 'call_ended')
        this.prompts.stopCall(callId)
      },
      onUserTranscript: (event) => this.actionGate.handleUserTranscript(event.callId, event.text),
      setTimeout: setTimer,
      clearTimeout: clearTimer
    }
    this.actionGate = new VoiceActionGate({
      store: deps.store,
      now,
      setTimer,
      clearTimer,
      emit: (callId, event) => this.emit(callId, event)
    })
    this.delegations = new VoiceDelegationCoordinator({
      store: deps.store,
      getRuntime: () => this.hostRuntime,
      emitAppend: (callId, event) =>
        this.emit(callId, { type: 'delegation_append', callId, event }),
      recordTranscript: (input) => {
        this.store.appendDelegationTranscript(input)
      },
      now,
      setTimer,
      clearTimer,
      driver: deps.delegationDriver ?? createLazyVoiceDelegationDriver(),
      ...(deps.delegationTimeoutMs !== undefined ? { timeoutMs: deps.delegationTimeoutMs } : {}),
      ...(deps.delegationMaxQueue !== undefined ? { maxQueue: deps.delegationMaxQueue } : {})
    })
    this.prompts = new VoiceProviderPromptBinding(
      this.store,
      (callId, event) => this.emit(callId, event),
      (callId) => this.delegations.activeDelegationId(callId)
    )
  }

  bindRuntime(runtime: OrcaRuntimeService): void {
    this.hostRuntime = runtime
    this.prompts.bindRuntime(runtime)
  }

  /** Startup recovery: active rows left by a dead host can never be resumed. */
  recoverOrphanedCalls(): VoiceCallRecord[] {
    const recovered = this.store.recoverOrphanedCalls(this.runtime.now())
    this.actionGate.recoverOnStartup()
    return recovered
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

  getOpenPendingAction(callId: string): VoicePendingAction | null {
    return this.store.getOpenPendingActionForCall(callId)
  }

  getProviderPrompts = (callId: string): VoiceProviderPrompt[] => this.prompts.getPrompts(callId)

  startCall(input: StartVoiceCallInput): Promise<VoiceCallStartResult> {
    return startVoiceCall(
      {
        store: this.store,
        broker: this.broker,
        runtime: this.runtime,
        platform: this.platform,
        apiBaseUrl: this.apiBaseUrl
      },
      input
    ).then((result) => {
      this.prompts.startCall(result.call)
      return result
    })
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
    const event = input.event
    if (event.kind === 'delegation_created') {
      this.delegations.handleCreated(input.callId, event.delegation)
      return
    }
    if (event.kind === 'delegation_cancelled') {
      this.delegations.handleCancelled(input.callId, event.cancellation)
      return
    }
    if (event.kind === 'delegation_ack') {
      this.delegations.handleAck(input.callId, event.ack)
      return
    }
    handleVoiceClientEvent(this.runtime, input)
  }

  readThread(botId: string, voiceSessionId: string): VoiceThreadHistory {
    return readVoiceThread(this.store, botId, voiceSessionId)
  }

  listCallsForBot(botId: string): VoiceCallRecord[] {
    return this.store.listCallsForBot(botId)
  }

  decidePendingAction(actionId: string, decision: 'approved' | 'denied'): VoicePendingAction {
    return this.actionGate.decideFromUi(actionId, decision)
  }

  respondProviderPrompt = (input: RespondProviderPromptInput): Promise<{ ok: true }> =>
    this.prompts.respond(input)

  async deleteVoiceThread(voiceSessionId: string): Promise<number> {
    return deleteServiceVoiceThread(
      this.store,
      this.runtime,
      voiceSessionId,
      (callId) => this.stopCallResources(callId, 'call_deleted'),
      (input) => this.endCall(input)
    )
  }

  async deleteCallsForBot(botId: string): Promise<number> {
    return deleteServiceVoiceBot(
      this.store,
      this.runtime,
      botId,
      (callId) => this.stopCallResources(callId, 'bot_deleted'),
      (input) => this.endCall(input)
    )
  }

  dispose(): void {
    this.prompts.dispose()
    this.delegations.dispose()
    this.actionGate.dispose()
    clearAllRuntimeTimers(this.runtime)
    this.listeners.clear()
  }

  private stopCallResources(callId: string, reason: string): void {
    this.actionGate.expireForCall(callId)
    this.delegations.cancelCall(callId, reason)
    this.prompts.stopCall(callId)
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
