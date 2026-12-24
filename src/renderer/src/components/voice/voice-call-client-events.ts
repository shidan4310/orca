import type { CallEvent } from '@mossai/mosslive/webrtc'
import type {
  VoiceCallClientEvent,
  VoiceCallEndReason,
  VoiceCallRecord,
  VoiceCallServerEvent,
  VoicePendingAction
} from '../../../../shared/realtime-voice/voice-call-types'
import type { VoiceDelegationAppendEvent } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import { mapSdkCallEventToClientEvent } from './voice-sdk-events'
import type { VoiceCallUiState } from './voice-call-types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export type VoiceCallClientEventHost = {
  getState(): VoiceCallUiState
  isEnding(): boolean
  currentCallId(): string | null
  setState(patch: Partial<VoiceCallUiState>): void
  setPendingAction(action: VoicePendingAction): void
  clearPendingAction(actionId?: string): void
  setProviderPrompts(prompts: unknown): void
  handleSdkDelegationEvent(raw: CallEvent): boolean
  handleBackendDelegationAppend(event: VoiceDelegationAppendEvent): void
  cleanupLocal(): void
  enqueueEvent(event: VoiceCallClientEvent): Promise<void>
  performHangup(reason: VoiceCallEndReason): Promise<void>
}

export function handleSdkCallEvent(host: VoiceCallClientEventHost, raw: CallEvent): void {
  if (host.handleSdkDelegationEvent(raw)) {
    return
  }
  const event = mapSdkCallEventToClientEvent(raw)
  if (!event) {
    return
  }
  if (event.kind === 'transcript') {
    host.setState(
      event.speaker === 'user' ? { userCaption: event.text } : { assistantCaption: event.text }
    )
  } else if (event.kind === 'interruption') {
    host.setState({ assistantCaption: '' })
  } else if (event.kind === 'error') {
    host.setState({ errorCode: event.code, errorMessage: event.message ?? event.code })
  }
  void host.enqueueEvent(event)
}

export function handleBackendVoiceCallFrame(host: VoiceCallClientEventHost, raw: unknown): void {
  if (!isRecord(raw) || typeof raw.type !== 'string') {
    return
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: subscription frames come from this backend's VoiceCallServerEvent union.
  const event = raw as VoiceCallServerEvent
  if (event.type === 'ready') {
    onCallSnapshot(host, event.call)
    if (event.call.endedAt === null) {
      const prompts = Array.isArray(event.providerPrompts)
        ? event.providerPrompts
        : event.providerPrompt
          ? [event.providerPrompt]
          : []
      host.setProviderPrompts(prompts)
    }
    if (event.call.endedAt === null && event.pendingAction?.status === 'pending') {
      host.setPendingAction(event.pendingAction)
    } else {
      host.clearPendingAction()
    }
    return
  }
  if (event.type === 'call') {
    onCallSnapshot(host, event.call)
    return
  }
  if (event.type === 'delegation_append') {
    host.handleBackendDelegationAppend(event.event)
    return
  }
  if (event.type === 'pending_action') {
    if (event.action.status === 'pending') {
      host.setPendingAction(event.action)
    } else {
      host.clearPendingAction(event.action.id)
    }
    return
  }
  if (event.type === 'provider_prompt') {
    host.setProviderPrompts(
      Array.isArray(event.prompts) ? event.prompts : event.prompt ? [event.prompt] : []
    )
    return
  }
  if (event.type === 'cap_warning') {
    host.setState({ warning: event.cap, call: event.call })
    return
  }
  if (event.type === 'end_requested') {
    if (!host.isEnding() && host.currentCallId() === event.callId) {
      void host.performHangup(event.reason)
    }
    return
  }
  if (event.type === 'error') {
    host.setState({ errorCode: event.code, errorMessage: event.message ?? event.code })
    return
  }
  if (event.type === 'ended') {
    host.clearPendingAction()
    host.cleanupLocal()
    host.setState({
      status: 'ended',
      call: event.call,
      endReason: event.call.endReason,
      warning: null
    })
  }
}

function onCallSnapshot(host: VoiceCallClientEventHost, call: VoiceCallRecord): void {
  if (call.endedAt !== null) {
    host.clearPendingAction()
    host.cleanupLocal()
    host.setState({
      status: 'ended',
      call,
      endReason: call.endReason,
      warning: null
    })
    return
  }
  host.setState({ call, startedAt: call.startedAt })
}
