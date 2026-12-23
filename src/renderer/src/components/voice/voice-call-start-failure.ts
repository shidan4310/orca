import type { VoiceCallClientEvent } from '../../../../shared/realtime-voice/voice-call-types'
import { voiceErrorCodeOf, voiceErrorMessageOf } from './voice-call-client-errors'
import type { VoiceCallRpc, VoiceCallUiState } from './voice-call-types'

export async function failVoiceCallStart(input: {
  currentCallId: string | null
  rpc: VoiceCallRpc
  enqueueEvent: (event: VoiceCallClientEvent) => Promise<void>
  cleanupLocal: () => void
  setState: (patch: Partial<VoiceCallUiState>) => void
  error: unknown
}): Promise<void> {
  if (input.currentCallId) {
    try {
      await input.rpc.end(input.currentCallId, 'provider_error')
    } catch {
      // Sending closed below still settles the record.
    }
    await input.enqueueEvent({ kind: 'closed', reason: 'provider_error' })
  }
  input.cleanupLocal()
  input.setState({
    status: 'error',
    call: null,
    startedAt: null,
    warning: null,
    errorCode: voiceErrorCodeOf(input.error),
    errorMessage: voiceErrorMessageOf(input.error)
  })
}
