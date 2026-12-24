import type { VoiceResumeGrantErrorData } from '../../shared/realtime-voice/voice-call-types'
import type { MossRealtimeError } from './moss-realtime-port'

const SAFE_PROVIDER_CODE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/

export function safeResumeProviderCode(code: string): string | null {
  const trimmed = code.trim()
  return SAFE_PROVIDER_CODE.test(trimmed) ? trimmed : null
}

/** Keep only non-secret retry/status facts from a provider resume failure. */
export function resumeGrantErrorData(error: MossRealtimeError): VoiceResumeGrantErrorData {
  const status =
    typeof error.status === 'number' &&
    Number.isInteger(error.status) &&
    error.status >= 100 &&
    error.status <= 599
      ? error.status
      : null
  const retryAfterMs =
    typeof error.retryAfterMs === 'number' &&
    Number.isFinite(error.retryAfterMs) &&
    error.retryAfterMs >= 0
      ? Math.ceil(error.retryAfterMs)
      : null
  return {
    retryable: error.retryable === true,
    status,
    retryAfterMs,
    providerCode: safeResumeProviderCode(error.code)
  }
}
