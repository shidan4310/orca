// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type {
  VoiceCallResumeGrantResult,
  VoiceMossGrant
} from '../../../../shared/realtime-voice/voice-call-types'
import { voiceResumeGrantErrorResponse, voiceResumeGrantForSdk } from './voice-resume-grant-error'

const GRANT: VoiceMossGrant = {
  protocol: { version: 'moss-live-rtc-v1', audio: 'rtp-opus' },
  connect_credential: 'rtc_connect_secret',
  rtc_configuration: { iceServers: [], iceTransportPolicy: 'relay' }
}

function rpcError(data: unknown): Error & { code: string; response: unknown } {
  return Object.assign(new Error('MOSS resume grant failed'), {
    code: 'voice_resume_grant_failed',
    response: {
      id: 'rpc',
      ok: false,
      error: { code: 'voice_resume_grant_failed', message: 'MOSS resume grant failed', data }
    }
  })
}

describe('voiceResumeGrantErrorResponse', () => {
  it('maps retryable 429 + Retry-After metadata to a Response with the provider code', async () => {
    const response = voiceResumeGrantErrorResponse(
      rpcError({
        retryable: true,
        status: 429,
        retryAfterMs: 5000,
        providerCode: 'rtc_grant_rate_limited'
      })
    )
    expect(response).toBeInstanceOf(Response)
    expect(response?.status).toBe(429)
    expect(response?.headers.get('Retry-After')).toBe('5')
    await expect(response?.json()).resolves.toMatchObject({
      error: { code: 'rtc_grant_rate_limited' }
    })
  })

  it('maps retryable transport failures to a 503 gateway response with a default retry delay', () => {
    const response = voiceResumeGrantErrorResponse(
      rpcError({ retryable: true, status: null, retryAfterMs: null, providerCode: null })
    )
    expect(response?.status).toBe(503)
    expect(response?.headers.get('Retry-After')).toBe('1')
  })

  it('maps terminal refusals without Retry-After and keeps terminal provider codes', async () => {
    const response = voiceResumeGrantErrorResponse(
      rpcError({
        retryable: false,
        status: 403,
        retryAfterMs: null,
        providerCode: 'permission_revoked'
      })
    )
    expect(response?.status).toBe(403)
    expect(response?.headers.get('Retry-After')).toBeNull()
    await expect(response?.json()).resolves.toMatchObject({
      error: { code: 'permission_revoked' }
    })
  })

  it('rejects malformed or missing error metadata so unrelated errors stay terminal', () => {
    expect(voiceResumeGrantErrorResponse(rpcError({ retryable: 'yes', status: 429 }))).toBeNull()
    expect(voiceResumeGrantErrorResponse(new Error('plain failure'))).toBeNull()
  })

  it('returns the grant on success and Response on mapped failure through the SDK callback helper', async () => {
    const result: VoiceCallResumeGrantResult = {
      grant: GRANT,
      model: 'moss-live-1.1',
      expiresAt: 1,
      apiBaseUrl: 'https://api.mosi.cn'
    }
    await expect(voiceResumeGrantForSdk(async () => result)).resolves.toBe(GRANT)
    const response = await voiceResumeGrantForSdk(async () => {
      throw rpcError({
        retryable: true,
        status: 429,
        retryAfterMs: 1000,
        providerCode: 'rtc_grant_rate_limited'
      })
    })
    expect(response).toBeInstanceOf(Response)
    if (!(response instanceof Response)) {
      throw new Error('expected a Response from the SDK resume callback')
    }
    expect(response.status).toBe(429)

    const unmapped = new Error('voice_key_missing')
    const rejecting = vi.fn(async () => {
      throw unmapped
    })
    await expect(voiceResumeGrantForSdk(rejecting)).rejects.toBe(unmapped)
  })
})
