import {
  MOSS_RTC_AUDIO_PROTOCOL,
  MOSS_RTC_PROTOCOL_VERSION,
  MossRealtimeError,
  defaultMossModel,
  type MossPortCreateGrantInput,
  type MossPortEndSessionInput,
  type MossPortResumeGrantInput,
  type MossRealtimeGrant,
  type MossRealtimePort,
  type MossSessionGrantResult
} from './moss-realtime-port'
import { MOSS_REALTIME_API_BASE_URL } from '../../shared/realtime-voice/voice-call-types'
import { getMainHttpClient } from '../network/http-client'

const DEFAULT_TIMEOUT_MS = 15_000
const RETRYABLE_CODES = new Set([
  'rtc_offer_pending',
  'rtc_admission_pending',
  'connection_retiring',
  'rtc_grant_rate_limited'
])
const TERMINAL_CODES = new Set([
  'permission_revoked',
  'insufficient_drain_budget',
  'resume_window_expired',
  'session_owner_lost',
  'microphone_unavailable',
  'invalid_public_request',
  'invalid_control_credential',
  'stale_control_credential'
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function parseRetryAfterMs(value: string | null, now = Date.now()): number | null {
  if (value === null) {
    return null
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return null
  }
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Number(trimmed) * 1000)
  }
  const at = Date.parse(trimmed)
  return Number.isFinite(at) ? Math.max(0, at - now) : null
}

function readErrorDetails(payload: unknown): {
  code: string | null
  message: string | null
} {
  if (!isRecord(payload)) {
    return { code: null, message: null }
  }
  const nested = isRecord(payload.error) ? payload.error : null
  const rawCode = nested?.code ?? payload.code
  const code =
    typeof rawCode === 'string' && rawCode.trim()
      ? rawCode.trim()
      : typeof rawCode === 'number' && Number.isFinite(rawCode)
        ? String(rawCode)
        : typeof payload.error_msg === 'string' && /^[a-z][a-z0-9_]*$/.test(payload.error_msg)
          ? payload.error_msg
          : null
  const message =
    typeof nested?.message === 'string'
      ? nested.message
      : typeof payload.error_msg === 'string'
        ? payload.error_msg
        : null
  return { code, message: message ? message.slice(0, 300) : null }
}

function parseGrantPayload(payload: unknown, now: number): MossSessionGrantResult {
  if (!isRecord(payload)) {
    throw new MossRealtimeError('invalid_moss_grant', 'MOSS returned an invalid realtime grant', {
      status: 502
    })
  }
  const protocol = isRecord(payload.protocol) ? payload.protocol : null
  const connectCredential = optionalString(payload.connect_credential)
  const rtcConfiguration = isRecord(payload.rtc_configuration) ? payload.rtc_configuration : null
  const version = optionalString(protocol?.version)
  const audio = optionalString(protocol?.audio)
  if (
    !protocol ||
    !connectCredential ||
    !rtcConfiguration ||
    version !== MOSS_RTC_PROTOCOL_VERSION ||
    audio !== MOSS_RTC_AUDIO_PROTOCOL
  ) {
    throw new MossRealtimeError('invalid_moss_grant', 'MOSS returned an invalid realtime grant', {
      status: 502
    })
  }
  const dataChannelProfile = optionalString(protocol.data_channel_profile)
  const maxConnectionSeconds = optionalNumber(protocol.max_connection_seconds)
  const expiresInRaw = optionalNumber(payload.expires_in)
  const expiresIn = expiresInRaw !== undefined && expiresInRaw > 0 ? expiresInRaw : undefined
  const pendingControlCredential = optionalString(payload.pending_control_credential)
  const grant: MossRealtimeGrant = {
    protocol: {
      version,
      audio,
      ...(dataChannelProfile ? { data_channel_profile: dataChannelProfile } : {}),
      ...(typeof protocol.trickle_ice === 'boolean' ? { trickle_ice: protocol.trickle_ice } : {}),
      ...(maxConnectionSeconds !== undefined
        ? { max_connection_seconds: maxConnectionSeconds }
        : {})
    },
    connect_credential: connectCredential,
    rtc_configuration: rtcConfiguration,
    ...(expiresIn !== undefined ? { expires_in: expiresIn } : {}),
    ...(pendingControlCredential ? { pending_control_credential: pendingControlCredential } : {})
  }
  return {
    grant,
    model: defaultMossModel(undefined),
    expiresAt: expiresIn !== undefined ? now + expiresIn * 1000 : null
  }
}

export type MossHttpTransport = (url: string, init: RequestInit) => Promise<Response>

function normalizeMossBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('MOSS API base URL is invalid')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('MOSS API base URL must not include credentials, query or hash')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('MOSS API base URL must use HTTPS')
  }
  const href = url.href.replace(/\/+$/, '')
  if (href.endsWith('/v1')) {
    throw new Error('MOSS API base URL must be the API root without /v1')
  }
  return href
}

export class MossLiveAdapter implements MossRealtimePort {
  private readonly baseUrl: string
  private readonly httpTransport: MossHttpTransport
  private readonly now: () => number
  private readonly timeoutMs: number

  constructor(
    options: {
      baseUrl?: string
      fetch?: MossHttpTransport
      now?: () => number
      timeoutMs?: number
    } = {}
  ) {
    this.baseUrl = normalizeMossBaseUrl(options.baseUrl ?? MOSS_REALTIME_API_BASE_URL)
    this.httpTransport = options.fetch ?? getMainHttpClient().fetch.bind(getMainHttpClient())
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  async createSessionGrant(input: MossPortCreateGrantInput): Promise<MossSessionGrantResult> {
    const model = defaultMossModel(input.model)
    const body: Record<string, unknown> = { model }
    if (input.userId) {
      body.user = input.userId
    }
    const result = await this.requestJson('grants', {
      apiKey: input.apiKey,
      body,
      ...(input.signal ? { signal: input.signal } : {})
    })
    return { ...parseGrantPayload(result, this.now()), model }
  }

  async createResumeGrant(input: MossPortResumeGrantInput): Promise<MossSessionGrantResult> {
    if (!input.mossSessionId || !input.controlCredential) {
      throw new MossRealtimeError(
        'invalid_resume_request',
        'A MOSS session id and control credential are required to resume',
        { status: 400 }
      )
    }
    const body: Record<string, unknown> = { control_credential: input.controlCredential }
    if (input.userId) {
      body.user = input.userId
    }
    const result = await this.requestJson(
      `sessions/${encodeURIComponent(input.mossSessionId)}/resume-grants`,
      { apiKey: input.apiKey, body }
    )
    return { ...parseGrantPayload(result, this.now()), model: defaultMossModel(undefined) }
  }

  async endSession(input: MossPortEndSessionInput): Promise<{ closed: boolean }> {
    if (!input.mossSessionId || !input.controlCredential) {
      throw new MossRealtimeError(
        'invalid_close_request',
        'A MOSS session id and control credential are required to close',
        { status: 400 }
      )
    }
    const result = await this.requestJson(
      `sessions/${encodeURIComponent(input.mossSessionId)}/close`,
      { apiKey: input.controlCredential, body: {} }
    )
    if (isRecord(result) && typeof result.state === 'string' && result.state !== 'closed') {
      throw new MossRealtimeError(
        'moss_close_unconfirmed',
        'MOSS did not confirm the session close',
        {
          status: 502
        }
      )
    }
    return { closed: true }
  }

  private async requestJson(
    path: string,
    options: { apiKey: string; body: Record<string, unknown>; signal?: AbortSignal }
  ): Promise<unknown> {
    const url = `${this.baseUrl}/v1/realtime/rtc/${path}`
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
    const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal
    let response: Response
    try {
      response = await this.httpTransport(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(options.body),
        redirect: 'error',
        signal
      })
    } catch (error) {
      if (options.signal?.aborted) {
        throw new MossRealtimeError('moss_request_aborted', 'MOSS API request was canceled', {
          retryable: false
        })
      }
      const isTimeout = error instanceof Error && error.name === 'TimeoutError'
      throw new MossRealtimeError(
        isTimeout ? 'moss_request_timeout' : 'moss_network_error',
        isTimeout ? 'MOSS API request timed out' : 'MOSS API request failed',
        { retryable: true }
      )
    }
    const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), this.now())
    let payload: unknown = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    if (!response.ok) {
      const details = readErrorDetails(payload)
      const code = details.code ?? `http_${response.status}`
      const retryable =
        response.status !== 403 &&
        !TERMINAL_CODES.has(code) &&
        (RETRYABLE_CODES.has(code) ||
          response.headers.has('retry-after') ||
          response.status === 429 ||
          response.status >= 500)
      throw new MossRealtimeError(
        code,
        details.message ?? `MOSS API request failed with HTTP ${response.status}`,
        {
          status: response.status,
          retryable,
          retryAfterMs
        }
      )
    }
    return payload
  }
}
