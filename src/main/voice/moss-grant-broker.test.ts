import { describe, expect, it } from 'vitest'
import { FakeMossRealtimeAdapter } from './fake-moss-realtime-adapter'
import { MossGrantBroker } from './moss-grant-broker'
import { MossRealtimeError } from './moss-realtime-port'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : ''
}

describe('MossGrantBroker', () => {
  it('requires a backend key before asking the port for a grant', async () => {
    const port = new FakeMossRealtimeAdapter()
    const broker = new MossGrantBroker({ port, resolveApiKey: async () => null })
    expect(await broker.hasApiKey()).toBe(false)
    await expect(
      broker.createSessionGrant({
        botId: 'bot-1',
        voiceSessionId: 'voice-session-1'
      })
    ).rejects.toMatchObject({ code: 'moss_api_key_missing' })
    expect(port.created).toEqual([])
  })

  it('passes the key only into the port and returns the default model grant', async () => {
    const port = new FakeMossRealtimeAdapter({ now: () => 2_000 })
    const broker = new MossGrantBroker({
      port,
      resolveApiKey: async () => ({ apiKey: 'saved-moss-key', source: 'saved' })
    })
    const result = await broker.createSessionGrant({
      botId: 'bot-1',
      voiceSessionId: 'voice-session-1'
    })
    expect(port.created).toEqual([
      {
        botId: 'bot-1',
        voiceSessionId: 'voice-session-1',
        model: 'moss-live-1.1',
        hadApiKey: true
      }
    ])
    expect(result).toMatchObject({
      model: 'moss-live-1.1',
      expiresAt: 122_000,
      grant: { connect_credential: 'rtc_connect_fake_1' }
    })
    expect(JSON.stringify(result)).not.toContain('saved-moss-key')
  })

  it('redacts keys and control credentials from port errors', async () => {
    const port = new FakeMossRealtimeAdapter()
    const apiKey = 'moss-secret-key'
    port.failNext(
      new MossRealtimeError('upstream_failed', `key ${apiKey} rejected`, { status: 502 })
    )
    const broker = new MossGrantBroker({
      port,
      resolveApiKey: async () => ({ apiKey, source: 'env' })
    })
    const error = await broker
      .createSessionGrant({ botId: 'bot-1', voiceSessionId: 'voice-session-1' })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(MossRealtimeError)
    expect(errorMessage(error)).not.toContain(apiKey)
    expect(error).toMatchObject({ code: 'upstream_failed', status: 502 })

    const controlCredential = 'rtc_control_secret'
    port.failNext(new Error(`cannot close with ${controlCredential}`))
    await expect(
      broker.endSession({ mossSessionId: 'moss-1', controlCredential })
    ).rejects.toMatchObject({ code: 'moss_close_failed' })

    port.failNext(new MossRealtimeError('close_failed', `bad ${controlCredential}`))
    const closeError = await broker
      .endSession({ mossSessionId: 'moss-1', controlCredential })
      .catch((caught: unknown) => caught)
    expect(errorMessage(closeError)).not.toContain(controlCredential)
    expect(closeError).toMatchObject({ code: 'close_failed' })
  })

  it('reports a key read failure without surfacing the underlying error', async () => {
    const broker = new MossGrantBroker({
      port: new FakeMossRealtimeAdapter(),
      resolveApiKey: async () => {
        throw new Error('decrypt failed for moss-secret-key')
      }
    })
    expect(await broker.hasApiKey()).toBe(false)
    const error = await broker
      .createResumeGrant({
        mossSessionId: 'moss-1',
        controlCredential: 'rtc_control_secret'
      })
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'moss_api_key_unreadable' })
    expect(errorMessage(error)).not.toContain('moss-secret-key')
  })
})
