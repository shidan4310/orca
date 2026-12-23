import { describe, expect, it } from 'vitest'
import { MossLiveAdapter, parseRetryAfterMs, type MossHttpTransport } from './moss-live-adapter'
import { MossRealtimeError } from './moss-realtime-port'

const API_KEY = 'moss-secret-key-do-not-leak'

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers)
  headers.set('Content-Type', 'application/json')
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers
  })
}

function grantPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocol: {
      version: 'moss-live-rtc-v1',
      audio: 'rtp-opus',
      data_channel_profile: 'moss-dc-v1',
      trickle_ice: false,
      max_connection_seconds: 3600
    },
    connect_credential: 'rtc_connect_grant_secret',
    rtc_configuration: {
      iceServers: [{ urls: 'turn:relay.example' }],
      iceTransportPolicy: 'relay'
    },
    expires_in: 120,
    ...overrides
  }
}

function captureTransport(response: Response | (() => Response)) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchMock = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return typeof response === 'function' ? response() : response
  }) satisfies MossHttpTransport
  return { calls, fetchMock }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : ''
}

describe('MossLiveAdapter', () => {
  it('requests a short-lived grant with the backend key and parses expiry fields', async () => {
    const { calls, fetchMock } = captureTransport(jsonResponse(grantPayload()))
    const adapter = new MossLiveAdapter({ fetch: fetchMock, now: () => 5_000 })
    const result = await adapter.createSessionGrant({
      apiKey: API_KEY,
      botId: 'bot-1',
      voiceSessionId: 'voice-session-1',
      model: 'moss-live-1.1',
      userId: 'user-1'
    })
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.mosi.cn/v1/realtime/rtc/grants')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.headers).toMatchObject({
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json'
    })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      model: 'moss-live-1.1',
      user: 'user-1'
    })
    expect(result).toEqual({
      model: 'moss-live-1.1',
      expiresAt: 125_000,
      grant: {
        protocol: {
          version: 'moss-live-rtc-v1',
          audio: 'rtp-opus',
          data_channel_profile: 'moss-dc-v1',
          trickle_ice: false,
          max_connection_seconds: 3600
        },
        connect_credential: 'rtc_connect_grant_secret',
        rtc_configuration: grantPayload().rtc_configuration,
        expires_in: 120
      }
    })
    expect(JSON.stringify(result)).not.toContain(API_KEY)
  })

  it('requests resume grants with session id and control credential, and closes sessions', async () => {
    const { calls, fetchMock } = captureTransport(jsonResponse(grantPayload()))
    const adapter = new MossLiveAdapter({ fetch: fetchMock, now: () => 10_000 })
    const resumed = await adapter.createResumeGrant({
      apiKey: API_KEY,
      mossSessionId: 'moss-session-123',
      controlCredential: 'rtc_control_secret',
      userId: 'user-1'
    })
    expect(calls[0].url).toBe(
      'https://api.mosi.cn/v1/realtime/rtc/sessions/moss-session-123/resume-grants'
    )
    expect(calls[0].init.headers).toMatchObject({ Authorization: `Bearer ${API_KEY}` })
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      control_credential: 'rtc_control_secret',
      user: 'user-1'
    })
    expect(resumed.expiresAt).toBe(130_000)
    expect(resumed.grant.connect_credential).toBe('rtc_connect_grant_secret')

    const close = captureTransport(jsonResponse({ state: 'closed' }))
    const closing = new MossLiveAdapter({ fetch: close.fetchMock })
    expect(
      await closing.endSession({
        mossSessionId: 'moss-session-123',
        controlCredential: 'rtc_control_secret'
      })
    ).toEqual({ closed: true })
    expect(close.calls[0].url).toBe(
      'https://api.mosi.cn/v1/realtime/rtc/sessions/moss-session-123/close'
    )
    expect(close.calls[0].init.headers).toMatchObject({
      Authorization: 'Bearer rtc_control_secret'
    })
    expect(JSON.parse(String(close.calls[0].init.body))).toEqual({})
  })

  it('rejects an explicit non-closed session close response', async () => {
    const { fetchMock } = captureTransport(jsonResponse({ state: 'closing' }))
    const adapter = new MossLiveAdapter({ fetch: fetchMock })
    await expect(
      adapter.endSession({
        mossSessionId: 'moss-session-123',
        controlCredential: 'rtc_control_secret'
      })
    ).rejects.toMatchObject({ code: 'moss_close_unconfirmed' })
  })

  it('maps API errors, Retry-After and gateway failures without leaking request secrets', async () => {
    const rateLimited = captureTransport(
      jsonResponse(
        {
          error: { code: 'rtc_grant_rate_limited', type: 'rate_limit_error', message: 'slow down' }
        },
        { status: 429, headers: { 'Retry-After': '5' } }
      )
    )
    const adapter = new MossLiveAdapter({ fetch: rateLimited.fetchMock })
    const error = await adapter
      .createSessionGrant({
        apiKey: API_KEY,
        botId: 'bot-1',
        voiceSessionId: 'voice-session-1',
        model: 'moss-live-1.1'
      })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(MossRealtimeError)
    expect(error).toMatchObject({
      code: 'rtc_grant_rate_limited',
      status: 429,
      retryable: true,
      retryAfterMs: 5_000
    })
    expect(errorMessage(error)).not.toContain(API_KEY)
    expect(errorMessage(error)).not.toContain('rtc_connect_grant_secret')

    const forbidden = captureTransport(
      jsonResponse(
        { error: { code: 102111001, type: 'permission_error', message: 'permission revoked' } },
        { status: 403, headers: { 'Retry-After': '5' } }
      )
    )
    const forbiddenError = await new Promise<unknown>((resolve) => {
      new MossLiveAdapter({ fetch: forbidden.fetchMock })
        .createSessionGrant({
          apiKey: API_KEY,
          botId: 'bot-1',
          voiceSessionId: 'voice-session-1',
          model: 'moss-live-1.1'
        })
        .catch(resolve)
    })
    expect(forbiddenError).toMatchObject({
      code: '102111001',
      status: 403,
      retryable: false
    })

    const gateway = captureTransport(new Response('<html>bad gateway</html>', { status: 502 }))
    const gatewayError = await new MossLiveAdapter({ fetch: gateway.fetchMock })
      .createSessionGrant({
        apiKey: API_KEY,
        botId: 'bot-1',
        voiceSessionId: 'voice-session-1',
        model: 'moss-live-1.1'
      })
      .catch((caught: unknown) => caught)
    expect(gatewayError).toMatchObject({
      code: 'http_502',
      status: 502,
      retryable: true
    })
  })

  it('refuses malformed grants and network failures without including grant data or credentials', async () => {
    const invalid = captureTransport(
      jsonResponse(grantPayload({ connect_credential: 'rtc_connect_leaky_secret', protocol: {} }))
    )
    const invalidError = await new MossLiveAdapter({ fetch: invalid.fetchMock })
      .createSessionGrant({
        apiKey: API_KEY,
        botId: 'bot-1',
        voiceSessionId: 'voice-session-1',
        model: 'moss-live-1.1'
      })
      .catch((caught: unknown) => caught)
    expect(invalidError).toMatchObject({ code: 'invalid_moss_grant', status: 502 })
    expect(errorMessage(invalidError)).not.toContain(API_KEY)
    expect(errorMessage(invalidError)).not.toContain('rtc_connect_leaky_secret')

    const networkError = await new MossLiveAdapter({
      fetch: async () => {
        throw new TypeError('socket closed')
      }
    })
      .createSessionGrant({
        apiKey: API_KEY,
        botId: 'bot-1',
        voiceSessionId: 'voice-session-1',
        model: 'moss-live-1.1'
      })
      .catch((caught: unknown) => caught)
    expect(networkError).toMatchObject({ code: 'moss_network_error', retryable: true })
    expect(errorMessage(networkError)).not.toContain(API_KEY)
  })

  it('validates the configured API base URL and retry-after formats', () => {
    expect(() => new MossLiveAdapter({ baseUrl: 'http://api.mosi.cn' })).toThrow('HTTPS')
    expect(() => new MossLiveAdapter({ baseUrl: 'https://api.mosi.cn/v1' })).toThrow('/v1')
    expect(() => new MossLiveAdapter({ baseUrl: 'https://user:pass@api.mosi.cn' })).toThrow(
      'credentials'
    )
    expect(() => new MossLiveAdapter({ baseUrl: 'http://127.0.0.1:8080' })).not.toThrow()
    expect(parseRetryAfterMs('12', 0)).toBe(12_000)
    expect(parseRetryAfterMs(new Date(20_000).toUTCString(), 5_000)).toBe(15_000)
    expect(parseRetryAfterMs('soon', 0)).toBeNull()
  })
})
