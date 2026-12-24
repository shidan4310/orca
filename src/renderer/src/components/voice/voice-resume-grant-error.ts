import type {
  VoiceCallResumeGrantResult,
  VoiceMossGrant,
  VoiceResumeGrantErrorData
} from '../../../../shared/realtime-voice/voice-call-types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validData(value: unknown): VoiceResumeGrantErrorData | null {
  if (!isRecord(value) || typeof value.retryable !== 'boolean') {
    return null
  }
  const status =
    value.status === undefined || value.status === null
      ? null
      : typeof value.status === 'number' &&
          Number.isInteger(value.status) &&
          value.status >= 100 &&
          value.status <= 599
        ? value.status
        : undefined
  const retryAfterMs =
    value.retryAfterMs === undefined || value.retryAfterMs === null
      ? null
      : typeof value.retryAfterMs === 'number' &&
          Number.isFinite(value.retryAfterMs) &&
          value.retryAfterMs >= 0
        ? value.retryAfterMs
        : undefined
  const providerCode =
    value.providerCode === undefined || value.providerCode === null
      ? null
      : typeof value.providerCode === 'string' &&
          /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value.providerCode)
        ? value.providerCode
        : undefined
  if (status === undefined || retryAfterMs === undefined || providerCode === undefined) {
    return null
  }
  return { retryable: value.retryable, status, retryAfterMs, providerCode }
}

/** Reads structured resume failure facts from an RPC error (or direct test error). */
export function voiceResumeGrantErrorData(error: unknown): VoiceResumeGrantErrorData | null {
  if (!isRecord(error)) {
    return null
  }
  const candidates: unknown[] = []
  if (isRecord(error.response) && isRecord(error.response.error)) {
    candidates.push(error.response.error.data)
  }
  if ('data' in error) {
    candidates.push(error.data)
  }
  candidates.push(error)
  for (const candidate of candidates) {
    const data = validData(candidate)
    if (data) {
      return data
    }
  }
  return null
}

/** Convert backend retry/status metadata into the Response the browser SDK expects from getResumeGrant. */
export function voiceResumeGrantErrorResponse(error: unknown): Response | null {
  const data = voiceResumeGrantErrorData(error)
  if (!data) {
    return null
  }
  const status =
    data.status !== null && data.status >= 400 && data.status <= 599
      ? data.status
      : data.retryable
        ? 503
        : 403
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (data.retryable) {
    const seconds =
      data.retryAfterMs !== null ? Math.max(1, Math.ceil(data.retryAfterMs / 1000)) : 1
    headers.set('Retry-After', String(seconds))
  }
  const code =
    data.providerCode ??
    (status === 429
      ? 'rtc_grant_rate_limited'
      : data.retryable
        ? 'rtc_connection_ended'
        : 'resume_grant_refused')
  return new Response(
    JSON.stringify({
      error: {
        code,
        message: data.retryable
          ? 'MOSS resume grant is temporarily unavailable'
          : 'MOSS resume grant was refused'
      }
    }),
    { status, headers }
  )
}

/** Run the desktop resume-grant RPC and feed retry/status failures back to the SDK as an HTTP-like Response. */
export async function voiceResumeGrantForSdk(
  request: () => Promise<VoiceCallResumeGrantResult>
): Promise<VoiceMossGrant | Response> {
  try {
    const result = await request()
    return result.grant
  } catch (error) {
    const response = voiceResumeGrantErrorResponse(error)
    if (response) {
      return response
    }
    throw error
  }
}
