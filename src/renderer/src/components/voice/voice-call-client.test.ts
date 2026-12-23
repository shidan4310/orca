import { describe, expect, it, vi } from 'vitest'
import type { CallEvent } from '@mossai/mosslive/webrtc'
import type {
  VoiceCallClientEvent,
  VoiceCallRecord,
  VoiceCallStartResult,
  VoiceMossGrant
} from '../../../../shared/realtime-voice/voice-call-types'
import { VoiceCallClient } from './voice-call-client'
import type {
  VoiceAudioHandles,
  VoiceCallClientDeps,
  VoiceCallRpc,
  VoiceRtcCall,
  VoiceRtcHandlers
} from './voice-call-types'

function makeGrant(): VoiceMossGrant {
  return {
    protocol: { version: 'moss-live-rtc-v1', audio: 'rtp-opus', max_connection_seconds: 3600 },
    connect_credential: 'rtc_connect_test',
    rtc_configuration: { iceServers: [], iceTransportPolicy: 'relay' },
    expires_in: 120
  }
}

function makeCall(overrides: Partial<VoiceCallRecord> = {}): VoiceCallRecord {
  return {
    callId: 'call-1',
    botId: 'bot-1',
    hostId: 'local',
    origin: 'macos-desktop',
    voiceSessionId: 'voice-call:call-1',
    mossSessionId: null,
    state: 'starting',
    caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
    model: 'moss-live-1.1',
    startedAt: 0,
    updatedAt: 0,
    endedAt: null,
    durationMs: 0,
    estimatedCostCny: 0,
    endReason: null,
    lastErrorCode: null,
    ...overrides
  }
}

async function flushAsync(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await Promise.resolve()
  }
}

function sdkEvent(action: string, data: Record<string, unknown> = {}): CallEvent {
  return { kind: 'event', action, data }
}

function makeHarness(options: { startError?: unknown; audioError?: unknown } = {}) {
  let now = 0
  let intervalCallback: (() => void) | null = null
  let backendOnEvent: ((event: unknown) => void) | null = null
  let rtcHandlers: VoiceRtcHandlers | null = null
  const sent: { callId: string; seq: number; event: VoiceCallClientEvent }[] = []
  const track = { enabled: true, stop: vi.fn() }
  const fakeStream = {
    getAudioTracks: () => [track],
    getTracks: () => [track]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double implements only the stream members used by the client.
  const stream = fakeStream as unknown as MediaStream
  const fakeAudioContext = { state: 'running', close: vi.fn() }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double implements only the audio context members used by the client.
  const audioContext = fakeAudioContext as unknown as AudioContext
  const audio: VoiceAudioHandles = { stream, audioContext, close: vi.fn() }
  const unsub = vi.fn()
  const startResult: VoiceCallStartResult = {
    call: makeCall(),
    botName: 'Atlas',
    grant: makeGrant(),
    model: 'moss-live-1.1',
    apiBaseUrl: 'https://api.mosi.cn'
  }
  const rpc: VoiceCallRpc = {
    start: vi.fn(async () => {
      if (options.startError) {
        throw options.startError
      }
      return startResult
    }),
    subscribe: vi.fn(async (_callId, onEvent) => {
      backendOnEvent = onEvent
      return unsub
    }),
    sendEvent: vi.fn(async (callId, seq, event) => {
      sent.push({ callId, seq, event })
    }),
    end: vi.fn(async () => ({ ok: true as const, call: makeCall({ state: 'ending' }) })),
    resumeGrant: vi.fn(async () => ({
      grant: makeGrant(),
      model: 'moss-live-1.1',
      expiresAt: 1,
      apiBaseUrl: 'https://api.mosi.cn'
    }))
  }
  const rtc: VoiceRtcCall = {
    sessionId: 'moss-session-1',
    hangup: vi.fn(async () => ({ sessionId: 'moss-session-1', audioDurationMs: 4_000 })),
    resume: vi.fn(async () => {}),
    setOutputMuted: vi.fn()
  }
  const openAudio = vi.fn(async () => {
    if (options.audioError) {
      throw options.audioError
    }
    return audio
  })
  const connect = vi.fn(async (input) => {
    rtcHandlers = input.handlers
    return rtc
  })
  const deps: VoiceCallClientDeps = {
    rpc,
    openAudio,
    connect,
    now: () => now,
    setInterval: (callback) => {
      intervalCallback = callback
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double only stores and passes the opaque interval handle back.
      return 1 as unknown as ReturnType<typeof setInterval>
    },
    clearInterval: vi.fn()
  }
  const client = new VoiceCallClient(deps)
  return {
    client,
    rpc,
    rtc,
    track,
    audio,
    unsub,
    sent,
    deps,
    startResult,
    handlers: () => rtcHandlers!,
    backendEvent: (event: unknown) => backendOnEvent?.(event),
    advance: (ms: number) => {
      now += ms
      intervalCallback?.()
    }
  }
}

describe('VoiceCallClient', () => {
  it('connects with the backend grant, streams captions, meters caps and toggles mutes', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    expect(harness.rpc.start).toHaveBeenCalledWith('bot-1')
    expect(harness.deps.connect).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://api.mosi.cn',
        grant: harness.startResult.grant,
        stream: harness.audio.stream,
        audioContext: harness.audio.audioContext,
        outputMuted: false
      })
    )
    const state = harness.client.getState()
    expect(state).toMatchObject({
      status: 'active',
      botId: 'bot-1',
      botName: 'Atlas',
      call: { callId: 'call-1' }
    })
    expect(harness.sent).toContainEqual({
      callId: 'call-1',
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-session-1' }
    })

    harness.backendEvent({
      type: 'cap_warning',
      callId: 'call-1',
      cap: 'cost',
      call: makeCall({ estimatedCostCny: 4 }),
      elapsedMs: 480_000,
      estimatedCostCny: 4
    })
    expect(harness.client.getState().warning).toBe('cost')

    harness.handlers().onEvent(sdkEvent('input.transcript.updated', { text: 'hello' }))
    expect(harness.client.getState().userCaption).toBe('hello')
    harness.handlers().onEvent(sdkEvent('output.transcript.done', { text: 'hi' }))
    expect(harness.client.getState().assistantCaption).toBe('hi')
    await flushAsync()
    expect(harness.sent.slice(-2).map((entry) => [entry.seq, entry.event.kind])).toEqual([
      [1, 'transcript'],
      [2, 'transcript']
    ])
    expect(
      harness.sent.slice(-2).map((entry) => entry.event.kind === 'transcript' && entry.event.final)
    ).toEqual([false, true])

    harness.advance(1_500)
    expect(harness.client.getState()).toMatchObject({
      elapsedMs: 1_500,
      estimatedCostCny: 0.0125
    })

    harness.client.toggleMicMuted()
    expect(harness.track.enabled).toBe(false)
    expect(harness.client.getState().micMuted).toBe(true)
    harness.client.toggleOutputMuted()
    expect(harness.rtc.setOutputMuted).toHaveBeenCalledWith(true)
    expect(harness.client.getState().outputMuted).toBe(true)
  })

  it('hangs up through the backend and SDK, reports the receipt and cleans up', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await harness.client.hangup('user_hangup')
    expect(harness.rpc.end).toHaveBeenCalledWith('call-1', 'user_hangup')
    expect(harness.rtc.hangup).toHaveBeenCalled()
    expect(harness.sent.at(-1)?.event).toEqual({
      kind: 'closed',
      reason: 'user_hangup',
      receipt: { sessionId: 'moss-session-1', audioDurationMs: 4_000 }
    })
    expect(harness.audio.close).toHaveBeenCalled()
    expect(harness.unsub).toHaveBeenCalled()
    expect(harness.deps.clearInterval).toHaveBeenCalled()
    expect(harness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'user_hangup'
    })
  })

  it('handles a backend end request without echoing another end call', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    harness.backendEvent({ type: 'end_requested', callId: 'call-1', reason: 'duration_cap' })
    await flushAsync()
    expect(harness.rpc.end).not.toHaveBeenCalled()
    expect(harness.rtc.hangup).toHaveBeenCalled()
    expect(harness.sent.at(-1)?.event).toMatchObject({
      kind: 'closed',
      reason: 'duration_cap'
    })
    expect(harness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'duration_cap'
    })
  })

  it('surfaces start errors without acquiring audio and settles failed connections', async () => {
    const missingKey = makeHarness({
      startError: Object.assign(new Error('missing key'), { code: 'voice_key_missing' })
    })
    await missingKey.client.startCall({ id: 'bot-1', name: 'Atlas' })
    expect(missingKey.client.getState()).toMatchObject({
      status: 'error',
      errorCode: 'voice_key_missing'
    })
    expect(missingKey.deps.openAudio).not.toHaveBeenCalled()

    const microphoneDenied = makeHarness({
      audioError: Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    })
    await microphoneDenied.client.startCall({ id: 'bot-1', name: 'Atlas' })
    expect(microphoneDenied.rpc.end).toHaveBeenCalledWith('call-1', 'provider_error')
    expect(microphoneDenied.sent).toContainEqual({
      callId: 'call-1',
      seq: 0,
      event: { kind: 'closed', reason: 'provider_error' }
    })
    expect(microphoneDenied.client.getState()).toMatchObject({
      status: 'error',
      errorCode: 'microphone_denied'
    })
    expect(microphoneDenied.unsub).toHaveBeenCalled()
  })

  it('maps SDK reconnect and unexpected end states and cleans up', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    harness.handlers().onState('recovering')
    expect(harness.client.getState().status).toBe('reconnecting')
    await flushAsync()
    expect(harness.sent.at(-1)?.event).toEqual({ kind: 'state', state: 'recovering' })
    harness.handlers().onState('ended', { code: 'provider_revoked' })
    await flushAsync()
    expect(harness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'provider_error'
    })
    expect(harness.audio.close).toHaveBeenCalled()
    expect(harness.unsub).toHaveBeenCalled()
    expect(harness.sent.at(-1)?.event).toMatchObject({
      kind: 'state',
      state: 'ended',
      reason: 'provider_revoked',
      mossSessionId: 'moss-session-1'
    })

    const endedHarness = makeHarness()
    await endedHarness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    endedHarness.backendEvent({
      type: 'ended',
      call: makeCall({ state: 'ended', endReason: 'cost_cap', endedAt: 10 })
    })
    expect(endedHarness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'cost_cap'
    })
    expect(endedHarness.audio.close).toHaveBeenCalled()
  })
})
