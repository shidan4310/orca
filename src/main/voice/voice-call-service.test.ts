import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_REALTIME_VOICE_SETTINGS } from '../../shared/realtime-voice/voice-settings'
import type {
  VoiceCallRecord,
  VoiceCallServerEvent
} from '../../shared/realtime-voice/voice-call-types'
import { FakeMossRealtimeAdapter } from './fake-moss-realtime-adapter'
import { MossGrantBroker } from './moss-grant-broker'
import { MossRealtimeError } from './moss-realtime-port'
import { VoiceCallError } from './voice-call-error'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore } from './voice-call-store'

const BOT = {
  id: 'bot-1',
  hostId: 'local' as const,
  name: 'Atlas',
  paused: false,
  realtimeVoice: undefined
}

function makeService(
  options: {
    platform?: NodeJS.Platform
    resolveKey?: () => Promise<{ apiKey: string; source: 'saved' | 'env' } | null>
  } = {}
) {
  const store = VoiceCallStore.open(':memory:')
  const port = new FakeMossRealtimeAdapter({ now: () => nowMs })
  const broker = new MossGrantBroker({
    port,
    resolveApiKey:
      options.resolveKey ?? (async () => ({ apiKey: 'saved-moss-key', source: 'saved' }))
  })
  let nextTimerId = 1
  const pending = new Map<number, { at: number; callback: () => void }>()
  const setTimer = (callback: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = nextTimerId++
    pending.set(id, { at: nowMs + ms, callback })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake scheduler only passes handles back to clearTimer.
    return id as unknown as ReturnType<typeof setTimeout>
  }
  const clearTimer = (handle: ReturnType<typeof setTimeout>): void => {
    pending.delete(Number(handle))
  }
  const advance = (ms: number): void => {
    nowMs += ms
    for (;;) {
      const due = [...pending.entries()]
        .filter(([, timer]) => timer.at <= nowMs)
        .sort((left, right) => left[1].at - right[1].at)[0]
      if (!due) {
        break
      }
      pending.delete(due[0])
      due[1].callback()
    }
  }
  const service = new VoiceCallService({
    store,
    broker,
    now: () => nowMs,
    platform: options.platform ?? 'darwin',
    rendererEndGraceMs: 10_000,
    setTimer,
    clearTimer
  })
  return { store, port, service, advance }
}

async function expectVoiceCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code })
}

let nowMs = 0

describe('VoiceCallService', () => {
  afterEach(() => {
    nowMs = 0
  })

  it('validates platform, settings, bot state, key and one active call per bot', async () => {
    const linux = makeService({ platform: 'linux' })
    await expectVoiceCode(
      linux.service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS }),
      'voice_not_macos'
    )
    linux.service.dispose()
    linux.store.dispose()

    const missingKey = makeService({ resolveKey: async () => null })
    await expectVoiceCode(
      missingKey.service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS }),
      'voice_key_missing'
    )
    missingKey.service.dispose()
    missingKey.store.dispose()

    const { service, store, port } = makeService()
    await expectVoiceCode(
      service.startCall({
        bot: BOT,
        settings: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled: false }
      }),
      'voice_disabled'
    )
    await expectVoiceCode(
      service.startCall({
        bot: { ...BOT, paused: true },
        settings: DEFAULT_REALTIME_VOICE_SETTINGS
      }),
      'voice_bot_paused'
    )
    await expectVoiceCode(
      service.startCall({
        bot: { ...BOT, realtimeVoice: { enabled: false } },
        settings: DEFAULT_REALTIME_VOICE_SETTINGS
      }),
      'voice_disabled'
    )

    const first = await service.startCall({
      bot: { ...BOT, realtimeVoice: { maxDurationMinutes: 30, maxCostCny: 9 } },
      settings: DEFAULT_REALTIME_VOICE_SETTINGS
    })
    expect(first.call).toMatchObject({
      botId: 'bot-1',
      state: 'starting',
      model: 'moss-live-1.1',
      caps: { maxDurationMinutes: 30, maxCostCny: 9, cnyPerMinute: 0.25 }
    })
    expect(first.botName).toBe('Atlas')
    expect(first.apiBaseUrl).toBe('https://api.mosi.cn')
    expect(first.grant.connect_credential).toBe('rtc_connect_fake_1')
    expect(JSON.stringify(first)).not.toContain('saved-moss-key')
    expect(port.created).toEqual([
      {
        botId: 'bot-1',
        voiceSessionId: first.call.voiceSessionId,
        model: 'moss-live-1.1',
        hadApiKey: true
      }
    ])

    await expectVoiceCode(
      service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS }),
      'voice_call_active'
    )
    expect(service.getActiveCall('bot-1')?.callId).toBe(first.call.callId)

    const ended = await service.endCall({ callId: first.call.callId })
    expect(ended).toMatchObject({ ok: true, call: { state: 'ending' } })
    expect((await service.endCall({ callId: first.call.callId })).ok).toBe(true)
    service.handleEvent({
      callId: first.call.callId,
      seq: 0,
      event: { kind: 'closed', reason: 'user_hangup' }
    })
    expect(store.getCall(first.call.callId)).toMatchObject({
      state: 'ended',
      endReason: 'user_hangup'
    })
    service.dispose()
    store.dispose()
  })

  it('allows an explicit per-bot enable even when the global default is off', async () => {
    const { service, store } = makeService()
    try {
      const started = await service.startCall({
        bot: { ...BOT, realtimeVoice: { enabled: true, maxCostCny: 10 } },
        settings: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled: false }
      })
      expect(started.call).toMatchObject({
        botId: 'bot-1',
        state: 'starting',
        caps: { maxDurationMinutes: 15, maxCostCny: 10, cnyPerMinute: 0.25 }
      })
    } finally {
      service.dispose()
      store.dispose()
    }
  })

  it('releases the bot after a grant failure and records the provider error safely', async () => {
    const { service, store, port } = makeService()
    port.failNext(
      new MossRealtimeError('rtc_grant_rate_limited', 'limited saved-moss-key', {
        status: 429,
        retryable: true
      })
    )
    await expectVoiceCode(
      service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS }),
      'voice_grant_failed'
    )
    expect(store.listActiveCalls()).toEqual([])
    const calls = store.listCallsForBot('bot-1')
    expect(calls[0]).toMatchObject({
      state: 'ended',
      endReason: 'provider_error',
      lastErrorCode: 'rtc_grant_rate_limited'
    })
    expect(JSON.stringify(calls[0])).not.toContain('saved-moss-key')
    const next = await service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS })
    expect(next.call.state).toBe('starting')
    service.dispose()
    store.dispose()
  })

  it('emits cap warnings and end requests from authoritative timers and finalizes on close receipt', async () => {
    const { service, store, advance } = makeService()
    const events: VoiceCallServerEvent[] = []
    const started = await service.startCall({
      bot: { ...BOT, realtimeVoice: { maxDurationMinutes: 15, maxCostCny: 100 } },
      settings: DEFAULT_REALTIME_VOICE_SETTINGS
    })
    const callId = started.call.callId
    service.subscribe(callId, (event) => events.push(event))
    service.handleEvent({
      callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-session-1' }
    })
    expect(service.getCall(callId)?.state).toBe('active')
    expect(service.getCall(callId)?.mossSessionId).toBe('moss-session-1')

    advance(12 * 60_000)
    expect(events.some((event) => event.type === 'cap_warning' && event.cap === 'duration')).toBe(
      true
    )
    expect(service.getCall(callId)?.state).toBe('active')

    advance(3 * 60_000)
    expect(events).toContainEqual({
      type: 'end_requested',
      callId,
      reason: 'duration_cap'
    })
    expect(service.getCall(callId)?.state).toBe('ending')

    service.handleEvent({
      callId,
      seq: 1,
      event: {
        kind: 'closed',
        reason: 'duration_cap',
        receipt: { sessionId: 'moss-session-1', audioDurationMs: 900_000 }
      }
    })
    expect(service.getCall(callId)).toMatchObject({
      state: 'ended',
      endReason: 'duration_cap',
      durationMs: 900_000,
      mossSessionId: 'moss-session-1'
    })
    expect(events.some((event) => event.type === 'ended')).toBe(true)
    service.dispose()
    store.dispose()
  })

  it('auto-finalizes after the renderer end grace period and enforces the cost cap', async () => {
    const { service, store, advance } = makeService()
    const started = await service.startCall({
      bot: { ...BOT, realtimeVoice: { maxDurationMinutes: 60, maxCostCny: 5 } },
      settings: DEFAULT_REALTIME_VOICE_SETTINGS
    })
    const callId = started.call.callId
    const events: VoiceCallServerEvent[] = []
    service.subscribe(callId, (event) => events.push(event))
    service.handleEvent({
      callId,
      seq: 0,
      event: { kind: 'usage', audioDurationMs: 20 * 60_000, mossSessionId: 'moss-1' }
    })
    expect(
      events.some((event) => event.type === 'end_requested' && event.reason === 'cost_cap')
    ).toBe(true)
    advance(10_000)
    expect(service.getCall(callId)).toMatchObject({
      state: 'ended',
      endReason: 'cost_cap'
    })
    expect(service.getActiveCall('bot-1')).toBeNull()
    service.dispose()
    store.dispose()
  })

  it('persists transcripts idempotently and notifies subscribers', async () => {
    const { service, store } = makeService()
    const started = await service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS })
    const callId = started.call.callId
    const events: VoiceCallServerEvent[] = []
    service.subscribe(callId, (event) => events.push(event))
    const transcript = {
      callId,
      seq: 1,
      at: 10,
      event: { kind: 'transcript' as const, speaker: 'user' as const, text: 'hello', final: false }
    }
    service.handleEvent(transcript)
    service.handleEvent({ ...transcript, event: { ...transcript.event, text: 'duplicate' } })
    service.handleEvent({
      callId,
      seq: 2,
      at: 20,
      event: { kind: 'transcript', speaker: 'assistant', text: 'hi', final: true }
    })
    expect(service.getTranscript(callId)).toEqual([
      { callId, seq: 1, at: 10, speaker: 'user', text: 'hello', final: false },
      { callId, seq: 2, at: 20, speaker: 'assistant', text: 'hi', final: true }
    ])
    expect(events.filter((event) => event.type === 'transcript')).toHaveLength(2)
    service.handleEvent({
      callId,
      seq: 3,
      event: { kind: 'interruption', runId: 'run-1' }
    })
    expect(events.some((event) => event.type === 'interruption')).toBe(true)
    service.dispose()
    store.dispose()
  })

  it('brokers resume grants without persisting the control credential and rejects session mismatches', async () => {
    const { service, store, port } = makeService()
    const started = await service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS })
    const callId = started.call.callId
    const result = await service.createResumeGrant({
      callId,
      sessionId: 'moss-session-9',
      controlCredential: 'rtc_control_secret'
    })
    expect(result.grant.connect_credential).toBe('rtc_connect_fake_2')
    expect(port.resumed[0]).toMatchObject({
      mossSessionId: 'moss-session-9',
      hadApiKey: true
    })
    expect(service.getCall(callId)?.mossSessionId).toBe('moss-session-9')
    expect(JSON.stringify(service.getCall(callId))).not.toContain('rtc_control_secret')
    await expectVoiceCode(
      service.createResumeGrant({
        callId,
        sessionId: 'moss-session-other',
        controlCredential: 'rtc_control_secret'
      }),
      'voice_session_mismatch'
    )
    await expectVoiceCode(
      service.createResumeGrant({
        callId: 'missing',
        sessionId: 'moss-session-9',
        controlCredential: 'rtc_control_secret'
      }),
      'voice_call_not_found'
    )
    service.dispose()
    store.dispose()
  })

  it('uses the default 15-minute duration cap before the default CNY 5 cost cap', async () => {
    const { service, store, advance } = makeService()
    const started = await service.startCall({
      bot: BOT,
      settings: DEFAULT_REALTIME_VOICE_SETTINGS
    })
    const callId = started.call.callId
    const events: VoiceCallServerEvent[] = []
    service.subscribe(callId, (event) => events.push(event))
    advance(14 * 60_000 + 59_000)
    expect(
      events.some((event) => event.type === 'end_requested' && event.reason === 'cost_cap')
    ).toBe(false)
    expect(service.getCall(callId)?.state).toBe('starting')
    advance(1_000)
    expect(events).toContainEqual({
      type: 'end_requested',
      callId,
      reason: 'duration_cap'
    })
    expect(
      events.some((event) => event.type === 'end_requested' && event.reason === 'cost_cap')
    ).toBe(false)
    service.dispose()
    store.dispose()
  })

  it('exposes safe retryable and terminal metadata for resume grant failures', async () => {
    const { service, store, port } = makeService()
    const started = await service.startCall({ bot: BOT, settings: DEFAULT_REALTIME_VOICE_SETTINGS })
    const callId = started.call.callId
    const controlCredential = 'rtc_control_secret'
    port.failNext(
      new MossRealtimeError('rtc_grant_rate_limited', `limited ${controlCredential}`, {
        status: 429,
        retryable: true,
        retryAfterMs: 5000
      })
    )
    const retryable = await service
      .createResumeGrant({ callId, sessionId: 'moss-session-1', controlCredential })
      .catch((caught: unknown) => caught)
    expect(retryable).toMatchObject({
      code: 'voice_resume_grant_failed',
      data: {
        retryable: true,
        status: 429,
        retryAfterMs: 5000,
        providerCode: 'rtc_grant_rate_limited'
      }
    })
    expect(JSON.stringify(retryable)).not.toContain(controlCredential)
    expect(JSON.stringify(retryable)).not.toContain('saved-moss-key')

    port.failNext(
      new MossRealtimeError('permission_revoked', 'revoked', {
        status: 403,
        retryable: false
      })
    )
    const terminal = await service
      .createResumeGrant({ callId, sessionId: 'moss-session-1', controlCredential })
      .catch((caught: unknown) => caught)
    expect(terminal).toMatchObject({
      code: 'voice_resume_grant_failed',
      data: {
        retryable: false,
        status: 403,
        retryAfterMs: null,
        providerCode: 'permission_revoked'
      }
    })
    service.dispose()
    store.dispose()
  })

  it('recovers orphaned active rows on startup and rejects events for ended calls', async () => {
    const { service, store } = makeService()
    const orphan: VoiceCallRecord = {
      callId: 'orphan-1',
      botId: 'bot-1',
      hostId: 'local' as const,
      origin: 'macos-desktop',
      voiceSessionId: 'voice-call:orphan-1',
      mossSessionId: null,
      state: 'active',
      caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
      model: 'moss-live-1.1',
      startedAt: 0,
      updatedAt: 0,
      endedAt: null,
      durationMs: 0,
      estimatedCostCny: 0,
      endReason: null,
      lastErrorCode: null
    }
    store.createCall(orphan)
    const recovered = service.recoverOrphanedCalls()
    expect(recovered).toHaveLength(1)
    expect(recovered[0]).toMatchObject({ state: 'ended', endReason: 'orphan_recovered' })
    expect(() =>
      service.handleEvent({
        callId: 'orphan-1',
        seq: 0,
        event: { kind: 'transcript', speaker: 'user', text: 'late', final: true }
      })
    ).toThrow(VoiceCallError)
    expect(() =>
      service.handleEvent({
        callId: 'orphan-1',
        seq: 0,
        event: { kind: 'closed', reason: 'user_hangup' }
      })
    ).not.toThrow()
    service.dispose()
    store.dispose()
  })
})
