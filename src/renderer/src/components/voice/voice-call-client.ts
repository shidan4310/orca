import type {
  VoiceCallClientEvent,
  VoiceCallEndReason
} from '../../../../shared/realtime-voice/voice-call-types'
import {
  handleBackendVoiceCallFrame,
  handleSdkCallEvent,
  type VoiceCallClientEventHost
} from './voice-call-client-events'
import * as lifecycle from './voice-call-client-lifecycle'
import { isRecordValue, voiceErrorMessageOf } from './voice-call-client-errors'
import { failVoiceCallStart } from './voice-call-start-failure'
import { VoiceCallPendingClient } from './voice-call-pending-client'
import { VoiceDelegationClientBridge } from './voice-delegation-client'
import { VoiceProviderPromptClient } from './voice-provider-prompt-client'
import { voiceResumeGrantForSdk } from './voice-resume-grant-error'
import {
  BUSY_VOICE_CALL_UI_STATUSES,
  INITIAL_VOICE_CALL_UI_STATE,
  type VoiceAudioHandles,
  type VoiceCallClientDeps,
  type VoiceCallUiState,
  type VoiceProviderPrompt,
  type VoiceProviderPromptResponse,
  type VoiceRtcCall
} from './voice-call-types'

export class VoiceCallClient {
  private state: VoiceCallUiState = INITIAL_VOICE_CALL_UI_STATE
  private readonly listeners = new Set<() => void>()
  private currentCallId: string | null = null
  private nextSeq = 0
  private sendChain: Promise<void> = Promise.resolve()
  private audio: VoiceAudioHandles | null = null
  private rtc: VoiceRtcCall | null = null
  private unsubscribeBackend: (() => void) | null = null
  private readonly ticker: lifecycle.VoiceCallTicker
  private ending = false
  private readonly pendingClient: VoiceCallPendingClient
  private readonly providerPrompts: VoiceProviderPromptClient
  private readonly delegation: VoiceDelegationClientBridge

  constructor(private readonly deps: VoiceCallClientDeps) {
    this.pendingClient = new VoiceCallPendingClient({
      getState: () => this.state,
      setState: (patch) => this.setState(patch),
      currentRtc: () => this.rtc,
      rpc: deps.rpc
    })
    this.delegation = new VoiceDelegationClientBridge({
      sendToBackend: (event) => {
        void this.enqueueEvent(event)
      },
      getRtc: () => this.rtc,
      isCallOpen: () => {
        const status = this.state.status
        return status !== 'ending' && status !== 'ended' && status !== 'error' && status !== 'idle'
      }
    })
    this.providerPrompts = new VoiceProviderPromptClient({
      getState: () => this.state,
      setState: (patch) => this.setState(patch),
      currentCallId: () => this.currentCallId,
      rpc: this.deps.rpc
    })
    this.ticker = new lifecycle.VoiceCallTicker(
      this.deps,
      () => this.state,
      (patch) => this.setState(patch)
    )
  }

  getState = (): VoiceCallUiState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async startCall(bot: { id: string; name: string }): Promise<void> {
    if (BUSY_VOICE_CALL_UI_STATUSES.has(this.state.status)) {
      return
    }
    this.cleanupLocal()
    this.ending = false
    this.nextSeq = 0
    this.sendChain = Promise.resolve()
    this.setState({
      ...INITIAL_VOICE_CALL_UI_STATE,
      status: 'starting',
      botId: bot.id,
      botName: bot.name
    })
    try {
      const started = await this.deps.rpc.start(bot.id)
      this.currentCallId = started.call.callId
      this.setState({
        status: 'connecting',
        call: started.call,
        startedAt: started.call.startedAt,
        elapsedMs: Math.max(0, this.now() - started.call.startedAt)
      })
      this.unsubscribeBackend = await this.deps.rpc.subscribe(
        started.call.callId,
        (event) => handleBackendVoiceCallFrame(this.eventHost, event),
        (error) => this.recordError(error, 'voice_backend_error')
      )
      this.ticker.start()
      const audio = await this.deps.openAudio()
      if (this.state.status !== 'connecting') {
        audio.close()
        return
      }
      this.audio = audio
      const rtc = await this.deps.connect({
        baseUrl: started.apiBaseUrl,
        grant: started.grant,
        stream: audio.stream,
        audioContext: audio.audioContext,
        outputMuted: this.state.outputMuted,
        handlers: {
          getResumeGrant: ({ sessionId, controlCredential }) =>
            voiceResumeGrantForSdk(() =>
              this.deps.rpc.resumeGrant(started.call.callId, sessionId, controlCredential)
            ),
          onState: (state, reason) => this.onSdkState(state, reason),
          onEvent: (event) => handleSdkCallEvent(this.eventHost, event)
        }
      })
      this.rtc = rtc
      // SDK reports active before connect() resolves; accept both, but never resurrect a canceled call.
      if (this.state.status !== 'connecting' && this.state.status !== 'active') {
        this.ending = true
        await rtc.hangup().catch(() => undefined)
        if (this.rtc === rtc) {
          this.rtc = null
        }
        return
      }
      this.setState({ status: 'active' })
      this.pendingClient.sendReadback()
      this.delegation.flush()
      await this.enqueueEvent({
        kind: 'state',
        state: 'active',
        mossSessionId: rtc.sessionId
      })
    } catch (error) {
      await this.failStart(error)
    }
  }

  async hangup(reason: VoiceCallEndReason = 'user_hangup'): Promise<void> {
    await this.performHangup(reason, true)
  }

  toggleMicMuted(): void {
    const muted = !this.state.micMuted
    lifecycle.applyVoiceMicMuted(this.audio?.stream, muted)
    this.setState({ micMuted: muted })
  }

  toggleOutputMuted(): void {
    const muted = !this.state.outputMuted
    lifecycle.applyVoiceOutputMuted(this.rtc, muted)
    this.setState({ outputMuted: muted })
  }

  reset(): void {
    if (BUSY_VOICE_CALL_UI_STATUSES.has(this.state.status)) {
      return
    }
    this.cleanupLocal()
    this.setState({ ...INITIAL_VOICE_CALL_UI_STATE })
  }

  decidePendingAction(decision: 'approved' | 'denied'): Promise<void> {
    return this.pendingClient.decide(decision)
  }

  respondToProviderPrompt = (prompt: VoiceProviderPrompt, response: VoiceProviderPromptResponse) =>
    this.providerPrompts.respond(prompt, response)

  private async performHangup(
    reason: VoiceCallEndReason,
    requestBackendEnd: boolean
  ): Promise<void> {
    if (this.state.status === 'starting' && this.currentCallId === null) {
      this.ending = true
      this.setState({ status: 'ended', endReason: reason, warning: null })
      return
    }
    const callId = this.currentCallId
    if (!callId || !lifecycle.canPerformVoiceHangup(this.state, callId, this.ending)) {
      return
    }
    this.ending = true
    this.pendingClient.clear()
    this.providerPrompts.reset()
    this.delegation.reset()
    this.setState({ status: 'ending', endReason: reason })
    if (requestBackendEnd) {
      try {
        await this.deps.rpc.end(callId, reason)
      } catch {
        // The MOSS hangup and fallback end timer still settle the backend call.
      }
    }
    let receipt
    try {
      if (this.rtc) {
        receipt = await this.rtc.hangup()
      }
    } catch (error) {
      this.recordError(error, 'hangup_failed')
    }
    await this.enqueueEvent({
      kind: 'closed',
      reason,
      ...(receipt ? { receipt } : {})
    })
    this.cleanupLocal()
    this.setState({ status: 'ended', endReason: reason, warning: null })
  }

  private failStart(error: unknown): Promise<void> {
    return failVoiceCallStart({
      currentCallId: this.currentCallId,
      rpc: this.deps.rpc,
      enqueueEvent: (event) => this.enqueueEvent(event),
      cleanupLocal: () => this.cleanupLocal(),
      setState: (patch) => this.setState(patch),
      error
    })
  }

  private onSdkState(
    state: 'active' | 'recovering' | 'disconnected' | 'ended',
    reason?: unknown
  ): void {
    lifecycle.applyVoiceSdkStateChange({
      ending: this.ending,
      state,
      ...(reason !== undefined ? { reason } : {}),
      ...(this.rtc?.sessionId ? { rtcSessionId: this.rtc.sessionId } : {}),
      ...(this.state.call?.mossSessionId
        ? { callMossSessionId: this.state.call.mossSessionId }
        : {}),
      onActive: () => {
        this.pendingClient.sendReadback()
        this.delegation.flush()
      },
      sendState: (event) => void this.enqueueEvent(event),
      cleanupLocal: () => this.cleanupLocal(),
      setState: (patch) => this.setState(patch)
    })
  }

  private readonly eventHost: VoiceCallClientEventHost = {
    getState: () => this.state,
    isEnding: () => this.ending,
    currentCallId: () => this.currentCallId,
    setState: (patch) => this.setState(patch),
    setPendingAction: (action) => this.pendingClient.setAction(action),
    clearPendingAction: (actionId) => this.pendingClient.clear(actionId),
    setProviderPrompts: (prompts) => this.providerPrompts.applyPrompts(prompts),
    handleSdkDelegationEvent: (raw) => this.delegation.handleSdkEvent(raw),
    handleBackendDelegationAppend: (event) => this.delegation.handleBackendAppend(event),
    cleanupLocal: () => this.cleanupLocal(),
    enqueueEvent: (event) => this.enqueueEvent(event),
    performHangup: (reason) => this.performHangup(reason, false)
  }

  private recordError(error: unknown, fallbackCode: string): void {
    const code = isRecordValue(error) && typeof error.code === 'string' ? error.code : fallbackCode
    this.setState({ errorCode: code.slice(0, 64), errorMessage: voiceErrorMessageOf(error) })
  }

  private enqueueEvent(event: VoiceCallClientEvent): Promise<void> {
    const callId = this.currentCallId
    if (!callId) {
      return Promise.resolve()
    }
    const seq = this.nextSeq
    this.nextSeq += 1
    const send = this.sendChain.then(() => this.deps.rpc.sendEvent(callId, seq, event))
    this.sendChain = send.catch((error: unknown) => {
      this.recordError(error, 'voice_event_failed')
    })
    return this.sendChain
  }

  private cleanupLocal(): void {
    this.pendingClient.clear()
    this.pendingClient.reset()
    this.providerPrompts.reset()
    this.delegation.reset()
    this.ticker.stop()
    this.unsubscribeBackend?.()
    this.unsubscribeBackend = null
    this.audio?.close()
    this.audio = null
    this.rtc = null
    this.currentCallId = null
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private setState(patch: Partial<VoiceCallUiState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) {
      listener()
    }
  }
}
