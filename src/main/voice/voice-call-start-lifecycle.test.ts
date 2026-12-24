import { describe, expect, it, vi } from 'vitest'
import type { VoiceMossGrant } from '../../shared/realtime-voice/voice-call-types'
import { DEFAULT_REALTIME_VOICE_SETTINGS } from '../../shared/realtime-voice/voice-settings'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore } from './voice-call-store'
import { VoiceCallError } from './voice-call-error'
import type { MossSessionGrantResult } from './moss-realtime-port'

const BOT = {
  id: 'bot-1',
  hostId: 'local' as const,
  name: 'Atlas',
  paused: false,
  realtimeVoice: undefined
}

const GRANT: VoiceMossGrant = {
  protocol: { version: 'moss-live-rtc-v1', audio: 'rtp-opus' },
  connect_credential: 'rtc_connect_test',
  rtc_configuration: { iceServers: [], iceTransportPolicy: 'relay' }
}

const GRANT_RESULT: MossSessionGrantResult = {
  grant: GRANT,
  model: 'moss-live-1.1',
  expiresAt: null
}

function makeService(createGrant: () => Promise<MossSessionGrantResult>) {
  const store = VoiceCallStore.open(':memory:')
  const broker = {
    hasApiKey: async () => true,
    createSessionGrant: vi.fn((_input: { signal?: AbortSignal }) => createGrant()),
    createResumeGrant: vi.fn(async () => GRANT_RESULT)
  }
  const service = new VoiceCallService({
    store,
    broker,
    platform: 'darwin',
    now: () => 1_000,
    setTimer: () => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake timer handle is never passed to a real clearTimeout.
      return 1 as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer: () => {}
  })
  return { store, service, broker }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve()
  }
}

describe('voice call start lifecycle cancellation', () => {
  it('rejects an already-aborted start without creating a call row', async () => {
    const { store, service } = makeService(async () => GRANT_RESULT)
    const controller = new AbortController()
    controller.abort()
    await expect(
      service.startCall({
        bot: BOT,
        settings: DEFAULT_REALTIME_VOICE_SETTINGS,
        signal: controller.signal
      })
    ).rejects.toMatchObject({ code: 'voice_start_cancelled' })
    expect(store.listActiveCalls()).toEqual([])
    expect(store.listCallsForBot('bot-1')).toEqual([])
    service.dispose()
    store.dispose()
  })

  it('cancels an in-flight grant, releases the lock and aborts the grant request signal', async () => {
    const deferred = Promise.withResolvers<MossSessionGrantResult>()
    const { store, service, broker } = makeService(() => deferred.promise)
    const controller = new AbortController()
    const pending = service.startCall({
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS,
      signal: controller.signal,
      createVoiceSession: vi.fn(async () => 'never-created')
    })
    await flush()
    const grantRequest = broker.createSessionGrant.mock.calls[0]?.[0]
    expect(grantRequest?.signal).toBe(controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'voice_start_cancelled' })
    expect(grantRequest?.signal?.aborted).toBe(true)
    expect(store.listActiveCalls()).toEqual([])
    expect(store.listCallsForBot('bot-1')[0]).toMatchObject({
      state: 'ended',
      endReason: 'renderer_lost',
      lastErrorCode: 'voice_start_cancelled'
    })
    deferred.resolve(GRANT_RESULT)
    await flush()
    expect(store.listActiveCalls()).toEqual([])
    expect(store.getActiveCallForBot('bot-1')).toBeNull()
    service.dispose()
    store.dispose()
  })

  it('aborts during voice-session creation and discards the late session without an orphan', async () => {
    const session = Promise.withResolvers<string>()
    const discard = vi.fn(async () => {})
    const { store, service } = makeService(async () => GRANT_RESULT)
    const controller = new AbortController()
    const pending = service.startCall({
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS,
      signal: controller.signal,
      createVoiceSession: () => session.promise,
      discardVoiceSession: discard
    })
    await flush()
    controller.abort()
    await expect(pending).rejects.toMatchObject({ code: 'voice_start_cancelled' })
    expect(store.listActiveCalls()).toEqual([])
    expect(discard).not.toHaveBeenCalled()
    session.resolve('session-late')
    await flush()
    expect(discard).toHaveBeenCalledWith('session-late')
    expect(store.getActiveCallForBot('bot-1')).toBeNull()
    service.dispose()
    store.dispose()
  })

  it('discards a session resolved after abort during the same await boundary', async () => {
    const discard = vi.fn(async () => {})
    const controller = new AbortController()
    const { store, service } = makeService(async () => GRANT_RESULT)
    await expect(
      service.startCall({
        bot: BOT,
        settings: DEFAULT_REALTIME_VOICE_SETTINGS,
        signal: controller.signal,
        createVoiceSession: async () => {
          controller.abort()
          return 'session-raced'
        },
        discardVoiceSession: discard
      })
    ).rejects.toMatchObject({ code: 'voice_start_cancelled' })
    expect(discard).toHaveBeenCalledWith('session-raced')
    expect(store.listActiveCalls()).toEqual([])
    expect(store.listCallsForBot('bot-1')[0]).toMatchObject({
      state: 'ended',
      endReason: 'renderer_lost',
      lastErrorCode: 'voice_start_cancelled'
    })
    service.dispose()
    store.dispose()
  })
})

describe('voice call owner loss and shutdown cleanup', () => {
  it('ends a connecting call immediately and discards its never-active voice session', async () => {
    const discard = vi.fn(async () => {})
    const { store, service } = makeService(async () => GRANT_RESULT)
    const started = await service.startCall({
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS,
      createVoiceSession: async () => 'session-starting',
      discardVoiceSession: discard
    })
    expect(started.call.state).toBe('starting')
    expect(service.endCallForOwnerLoss(started.call.callId)).toMatchObject({
      state: 'ended',
      endReason: 'renderer_lost'
    })
    expect(discard).toHaveBeenCalledWith('session-starting')
    expect(store.listActiveCalls()).toEqual([])
    service.dispose()
    store.dispose()
  })

  it('ends an active call on owner loss but retains its voice session history', async () => {
    const discard = vi.fn(async () => {})
    const { store, service } = makeService(async () => GRANT_RESULT)
    const started = await service.startCall({
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS,
      createVoiceSession: async () => 'session-active',
      discardVoiceSession: discard
    })
    service.handleEvent({
      callId: started.call.callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-1' }
    })
    expect(service.getCall(started.call.callId)?.state).toBe('active')
    expect(service.endCallForOwnerLoss(started.call.callId)).toMatchObject({
      state: 'ended',
      endReason: 'renderer_lost'
    })
    expect(discard).not.toHaveBeenCalled()
    expect(store.listActiveCalls()).toEqual([])
    service.dispose()
    store.dispose()
  })

  it('finalizes all open calls with app_quit on shutdown and clears runtime state', async () => {
    const discard = vi.fn(async () => {})
    const { store, service } = makeService(async () => GRANT_RESULT)
    const started = await service.startCall({
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS,
      createVoiceSession: async () => 'session-quit',
      discardVoiceSession: discard
    })
    service.handleEvent({
      callId: started.call.callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-1' }
    })
    const ended = service.shutdown('app_quit')
    expect(ended).toHaveLength(1)
    expect(ended[0]).toMatchObject({ state: 'ended', endReason: 'app_quit' })
    expect(store.listActiveCalls()).toEqual([])
    expect(discard).not.toHaveBeenCalled()
    expect(() =>
      service.handleEvent({
        callId: started.call.callId,
        seq: 1,
        event: { kind: 'state', state: 'active' }
      })
    ).toThrow(VoiceCallError)
    service.dispose()
    store.dispose()
  })
})
