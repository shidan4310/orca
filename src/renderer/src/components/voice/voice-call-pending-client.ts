import type { VoicePendingAction } from '../../../../shared/realtime-voice/voice-call-types'
import { voiceErrorCodeOf } from './voice-call-client-errors'
import type { VoiceCallRpc, VoiceCallUiState, VoiceRtcCall } from './voice-call-types'
import { VoicePendingReadbackTracker } from './voice-pending-readback'

export type VoiceCallPendingHost = {
  getState(): VoiceCallUiState
  setState(patch: Partial<VoiceCallUiState>): void
  currentRtc(): VoiceRtcCall | null
  rpc: VoiceCallRpc
}

/** Owns pending-action state transitions, desktop decisions and MOSS spoken readback. */
export class VoiceCallPendingClient {
  private readonly readback = new VoicePendingReadbackTracker()

  constructor(private readonly host: VoiceCallPendingHost) {}

  reset(): void {
    this.readback.reset()
  }

  setAction(action: VoicePendingAction): void {
    if (action.status !== 'pending') {
      this.clear(action.id)
      return
    }
    const current = this.host.getState().pendingAction
    if (current?.id === action.id) {
      this.host.setState({ pendingAction: action })
    } else {
      this.host.setState({ pendingAction: action, pendingDecision: null, pendingError: null })
    }
    this.sendReadback(action)
  }

  clear(actionId?: string): void {
    const state = this.host.getState()
    if (actionId !== undefined && state.pendingAction?.id !== actionId) {
      return
    }
    if (
      state.pendingAction === null &&
      state.pendingDecision === null &&
      state.pendingError === null
    ) {
      return
    }
    this.host.setState({ pendingAction: null, pendingDecision: null, pendingError: null })
  }

  applyUpdate(action: VoicePendingAction): void {
    if (action.status === 'pending') {
      this.setAction(action)
    } else {
      this.clear(action.id)
    }
  }

  sendReadback(action = this.host.getState().pendingAction): void {
    if (!action || action.status !== 'pending') {
      return
    }
    const rtc = this.host.currentRtc()
    if (!rtc) {
      return
    }
    const event = this.readback.take(action)
    if (!event) {
      return
    }
    try {
      if (!rtc.sendEvent(event)) {
        this.readback.forget(action.id)
      }
    } catch {
      this.readback.forget(action.id)
    }
  }

  async decide(decision: 'approved' | 'denied'): Promise<void> {
    const state = this.host.getState()
    const pending = state.pendingAction
    if (
      !pending ||
      pending.status !== 'pending' ||
      pending.requiredSource !== 'ui' ||
      state.pendingDecision !== null
    ) {
      return
    }
    const actionId = pending.id
    this.host.setState({ pendingDecision: decision, pendingError: null })
    try {
      const result = await this.host.rpc.decidePendingAction(actionId, decision)
      if (result?.action) {
        this.applyUpdate(result.action)
      }
      if (this.host.getState().pendingAction?.id === actionId) {
        this.host.setState({ pendingDecision: null })
      }
    } catch (error) {
      if (this.host.getState().pendingAction?.id !== actionId) {
        return
      }
      this.host.setState({ pendingDecision: null, pendingError: voiceErrorCodeOf(error) })
    }
  }
}
