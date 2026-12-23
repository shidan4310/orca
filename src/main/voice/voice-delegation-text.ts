import type { VoiceCallRecord } from '../../shared/realtime-voice/voice-call-types'

export const VOICE_DELEGATION_DEFAULT_TIMEOUT_MS = 600_000
export const VOICE_DELEGATION_PROGRESS_MAX_BYTES = 600

export function isActiveVoiceCall(call: VoiceCallRecord | null): call is VoiceCallRecord {
  return call !== null && call.endedAt === null && call.state !== 'ending' && call.state !== 'ended'
}

function stripControls(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ')
}

export function normalizeDelegationProgress(text: string): string | null {
  const compact = stripControls(text).replace(/\s+/g, ' ').trim()
  if (!compact) {
    return null
  }
  const chars = Array.from(compact)
  if (chars.length > 2000) {
    return null
  }
  let out = ''
  let bytes = 0
  for (const char of chars) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > VOICE_DELEGATION_PROGRESS_MAX_BYTES) {
      break
    }
    out += char
    bytes += size
  }
  return out.trim() || null
}

export function normalizeDelegationFinal(text: string): string | null {
  const compact = stripControls(text).trim()
  if (!compact) {
    return null
  }
  const chars = Array.from(compact)
  return chars.length <= 2000 ? compact : chars.slice(0, 2000).join('')
}

export function normalizeDelegationError(error: unknown): string {
  const raw =
    typeof error === 'string' ? error : error instanceof Error && error.message ? error.message : ''
  const compact = stripControls(raw).replace(/\s+/g, ' ').trim()
  if (!compact) {
    return ''
  }
  const chars = Array.from(compact)
  return chars.length <= 500 ? compact : chars.slice(0, 500).join('')
}
