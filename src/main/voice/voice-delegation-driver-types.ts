import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { VoiceCallRecord } from '../../shared/realtime-voice/voice-call-types'
import type { VoiceDelegationRequest } from '../../shared/realtime-voice/voice-delegation-protocol'

export type VoiceDelegationDriverResult =
  | { status: 'completed'; result: string }
  | { status: 'failed'; error?: string }
  | { status: 'cancelled' }

export type VoiceDelegationDriverInput = {
  runtime: OrcaRuntimeService
  call: VoiceCallRecord
  request: VoiceDelegationRequest
  onProgress: (text: string) => void
}

export type VoiceDelegationHandle = {
  result: Promise<VoiceDelegationDriverResult>
  cancel(reason?: string): Promise<void> | void
  dispose?(): void
}

export type VoiceDelegationDriver = {
  start(input: VoiceDelegationDriverInput): Promise<VoiceDelegationHandle>
}
