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
import { createVoiceCallResumeGrant } from './voice-call-service-resume'
import { endVoiceCallForOwnerLoss, shutdownVoiceCalls } from './voice-call-service-owner'
import type { VoiceProviderPrompt } from '../../shared/realtime-voice/voice-provider-prompt'
import {
  deleteServiceVoiceBot,
  deleteServiceVoiceThread,
  readVoiceThread
} from './voice-call-service-thread'
import { startVoiceCall, type StartVoiceCallInput } from './voice-call-service-start'
import { listVoiceCallSummaries } from './voice-call-service-summary'
import type { VoiceCallStore } from './voice-call-store'
import type { VoiceBotCallSummaryList } from '../../shared/realtime-voice/voice-call-summary'
import { VoiceSessionDiscardRegistry } from './voice-session-discard-registry'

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
  private readonly startDiscards = new VoiceSessionDiscardRegistry()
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
        // Normal hangup stops MOSS frames but lets delegated voice-thread turns finish.
        this.prompts.stopCall(callId)
        this.startDiscards.discard(callId)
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
      const discard = input.discardVoiceSession
      if (discard) {
        this.startDiscards.remember(result.call, () => discard(result.call.voiceSessionId))
      }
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

  createResumeGrant(input: {
    callId: string
    sessionId: string
    controlCredential: string
  }): Promise<VoiceCallResumeGrantResult> {
    return createVoiceCallResumeGrant(
      {
        store: this.store,
        broker: this.broker,
        runtime: this.runtime,
        apiBaseUrl: this.apiBaseUrl
      },
      input
    )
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
    if (event.kind === 'state' && event.state === 'active') {
      this.startDiscards.forget(input.callId)
    }
  }

  readThread(botId: string, voiceSessionId: string): VoiceThreadHistory {
    return readVoiceThread(this.store, botId, voiceSessionId)
  }

  listCallSummaries(botId: string, limit?: number): VoiceBotCallSummaryList {
    return listVoiceCallSummaries(this.store, botId, limit, this.runtime.now())
  }

  listCallsForBot(botId: string): VoiceCallRecord[] {
    return this.store.listCallsForBot(botId)
  }

  decidePendingAction(actionId: string, decision: 'approved' | 'denied'): VoicePendingAction {
    return this.actionGate.decideFromUi(actionId, decision)
  }

  respondProviderPrompt = (input: RespondProviderPromptInput): Promise<{ ok: true }> =>
    this.prompts.respond(input)

  endCallForOwnerLoss(callId: string): VoiceCallRecord | null {
    return endVoiceCallForOwnerLoss({ store: this.store, runtime: this.runtime }, callId)
  }

  shutdown(reason: VoiceCallEndReason = 'app_quit'): VoiceCallRecord[] {
    const ended = shutdownVoiceCalls({ store: this.store, runtime: this.runtime }, reason)
    this.delegations.dispose()
    return ended
  }

  async deleteVoiceThread(voiceSessionId: string): Promise<number> {
    this.startDiscards.forgetCalls(this.store.listCallsForVoiceSession(voiceSessionId))
    return deleteServiceVoiceThread(
      this.store,
      this.runtime,
      voiceSessionId,
      (callId) => this.stopCallResources(callId, 'call_deleted'),
      (input) => this.endCall(input)
    )
  }

  async deleteCallsForBot(botId: string): Promise<number> {
    this.startDiscards.forgetCalls(this.store.listCallsForBot(botId, 100_000))
    return deleteServiceVoiceBot(
      this.store,
      this.runtime,
      botId,
      (callId) => this.stopCallResources(callId, 'bot_deleted'),
      (input) => this.endCall(input)
    )
  }

  dispose(): void {
    try {
      this.shutdown('app_quit')
    } catch {
      // Store may already be closing; resource teardown below still runs.
    }
    this.startDiscards.clear()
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
