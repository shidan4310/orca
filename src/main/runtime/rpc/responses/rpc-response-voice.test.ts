import { describe, expect, it } from 'vitest'
import { VoiceCallError } from '../../../voice/voice-call-error'
import { mapRuntimeError } from './rpc-response'

describe('mapRuntimeError VoiceCallError data', () => {
  it('preserves safe structured resume failure metadata without secrets', () => {
    const data = {
      retryable: true,
      status: 429,
      retryAfterMs: 2500,
      providerCode: 'rtc_grant_rate_limited'
    }
    const failure = mapRuntimeError(
      'req-1',
      { runtimeId: 'runtime-1' },
      new VoiceCallError('voice_resume_grant_failed', undefined, data)
    )
    expect(failure).toMatchObject({
      ok: false,
      error: {
        code: 'voice_resume_grant_failed',
        message: 'Could not reconnect the MOSS voice session.',
        data
      }
    })
  })
})
