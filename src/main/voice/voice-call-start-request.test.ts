import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { Bot } from '../../shared/bot-types'
import type { VoiceCallStartResult } from '../../shared/realtime-voice/voice-call-types'
import { DEFAULT_REALTIME_VOICE_SETTINGS } from '../../shared/realtime-voice/voice-settings'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { DesktopRuntimeSenderLifecycle } from '../ipc/runtime-client/desktop-runtime-sender-lifecycle'
import type { MossSessionGrantResult } from './moss-realtime-port'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore } from './voice-call-store'
import { startRpcVoiceCall } from './voice-call-start-request'

const mocks = vi.hoisted(() => ({
  startBotSession: vi.fn(async () => 'voice-session-1'),
  deleteOrcaChat: vi.fn(async () => ({ outcome: 'deleted' as const }))
}))
vi.mock('../bots/bot-chat-session', () => ({ startBotSession: mocks.startBotSession }))
vi.mock('../native-chat/chat-deletion/orca-chat-delete', () => ({
  deleteOrcaChat: mocks.deleteOrcaChat
}))

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the start request only reads the bot fields listed here.
const BOT = {
  id: 'bot-1',
  hostId: 'local' as const,
  name: 'Atlas',
  paused: false,
  realtimeVoice: undefined,
  agent: 'codex'
} as Bot

const GRANT_RESULT: MossSessionGrantResult = {
  grant: {
    protocol: { version: 'moss-live-rtc-v1', audio: 'rtp-opus' },
    connect_credential: 'rtc_connect_test',
    rtc_configuration: { iceServers: [], iceTransportPolicy: 'relay' }
  },
  model: 'moss-live-1.1',
  expiresAt: null
}

class FakeWebContents extends EventEmitter {
  id = 7
  isDestroyed = (): boolean => false
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
  }
}

function harness(createGrant = async () => GRANT_RESULT) {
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
  const registrations = new Map<string, { cleanup: () => void; connectionId?: string }>()
  const runtime = {
    registerSubscriptionCleanup: vi.fn((id: string, cleanup: () => void, connectionId?: string) => {
      registrations.set(id, { cleanup, connectionId })
    }),
    cleanupSubscription: vi.fn((id: string) => {
      const entry = registrations.get(id)
      registrations.delete(id)
      entry?.cleanup()
    }),
    cleanupSubscriptionsForConnection: vi.fn((connectionId: string) => {
      for (const [id, entry] of Array.from(registrations.entries())) {
        if (entry.connectionId === connectionId) {
          registrations.delete(id)
          entry.cleanup()
        }
      }
    })
  }
  const lifecycle = new DesktopRuntimeSenderLifecycle(runtime)
  const sender = new FakeWebContents()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: lifecycle only uses the fake sender's event and id surface.
  const webContents = sender as unknown as WebContents
  const connectionId = lifecycle.connectionIdFor(webContents)
  const stop = (reason: 'crashed' | 'destroyed' | 'navigated'): void => {
    if (reason === 'destroyed') {
      sender.emit('destroyed')
    } else if (reason === 'navigated') {
      sender.emit('did-navigate')
    } else {
      sender.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    }
  }
  const start = (): Promise<VoiceCallStartResult> =>
    startRpcVoiceCall({
      service,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: startRpcVoiceCall only registers/cleans subscription callbacks on the runtime.
      runtime: runtime as unknown as OrcaRuntimeService,
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS,
      title: 'Voice call · test',
      connectionId
    })
  return { store, service, broker, runtime, registrations, start, stop }
}

beforeEach(() => {
  mocks.startBotSession.mockClear()
  mocks.deleteOrcaChat.mockClear()
})

describe('desktop voice call owner lifecycle', () => {
  it('ends and discards an orphan voice session when the renderer crashes while connecting', async () => {
    const ctx = harness()
    const started = await ctx.start()
    expect(started.call.state).toBe('starting')
    expect(ctx.registrations.size).toBe(1)
    ctx.stop('crashed')
    await flush()
    expect(ctx.service.getCall(started.call.callId)).toMatchObject({
      state: 'ended',
      endReason: 'renderer_lost'
    })
    expect(ctx.store.listActiveCalls()).toEqual([])
    await vi.waitFor(() =>
      expect(mocks.deleteOrcaChat).toHaveBeenCalledWith(expect.anything(), 'voice-session-1', {
        preserveVoiceCalls: true
      })
    )
    ctx.service.dispose()
    ctx.store.dispose()
  })

  it('ends an active call on webContents destroyed but retains its voice thread history', async () => {
    const ctx = harness()
    const started = await ctx.start()
    ctx.service.handleEvent({
      callId: started.call.callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-1' }
    })
    const endSpy = vi.spyOn(ctx.service, 'endCallForOwnerLoss')
    ctx.stop('destroyed')
    await flush()
    expect(ctx.service.getCall(started.call.callId)).toMatchObject({
      state: 'ended',
      endReason: 'renderer_lost'
    })
    expect(endSpy).toHaveBeenCalledWith(started.call.callId)
    expect(mocks.deleteOrcaChat).not.toHaveBeenCalled()
    ctx.service.dispose()
    ctx.store.dispose()
  })

  it('cancels a start race when the renderer disappears before the grant resolves', async () => {
    const deferred = Promise.withResolvers<MossSessionGrantResult>()
    const ctx = harness(() => deferred.promise)
    const pending = ctx.start()
    await flush()
    ctx.stop('crashed')
    await expect(pending).rejects.toMatchObject({ code: 'voice_start_cancelled' })
    expect(ctx.broker.createSessionGrant).toHaveBeenCalledTimes(1)
    const request = ctx.broker.createSessionGrant.mock.calls[0]?.[0]
    expect(request.signal?.aborted).toBe(true)
    expect(ctx.store.listActiveCalls()).toEqual([])
    deferred.resolve(GRANT_RESULT)
    await flush()
    expect(ctx.store.listActiveCalls()).toEqual([])
    ctx.service.dispose()
    ctx.store.dispose()
  })

  it('releases the owner watch after a normal ended event so a later close is a no-op', async () => {
    const ctx = harness()
    const started = await ctx.start()
    ctx.service.handleEvent({
      callId: started.call.callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-1' }
    })
    const endSpy = vi.spyOn(ctx.service, 'endCallForOwnerLoss')
    ctx.service.handleEvent({
      callId: started.call.callId,
      seq: 1,
      event: { kind: 'closed', reason: 'user_hangup' }
    })
    expect(ctx.registrations.size).toBe(0)
    ctx.stop('destroyed')
    await flush()
    expect(endSpy).not.toHaveBeenCalled()
    expect(mocks.deleteOrcaChat).not.toHaveBeenCalled()
    ctx.service.dispose()
    ctx.store.dispose()
  })
})
