import { describe, expect, it, vi } from 'vitest'
import type { CallEvent } from '@mossai/mosslive/webrtc'
import type {
  VoiceCallClientEvent,
  VoiceCallRecord,
  VoiceCallStartResult,
  VoiceMossGrant,
  VoicePendingAction
} from '../../../../shared/realtime-voice/voice-call-types'
import { buildVoiceDelegationAppendEvent } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import type { VoiceProviderPrompt } from '../../../../shared/realtime-voice/voice-provider-prompt'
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
    caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.25 },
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

function makePendingAction(overrides: Partial<VoicePendingAction> = {}): VoicePendingAction {
  return {
    id: 'pending-1',
    callId: 'call-1',
    botId: 'bot-1',
    voiceSessionId: 'voice-session-1',
    turnId: null,
    kind: 'files.write',
    risk: 'mutate',
    summary: 'Write file',
    argsDigest: 'sha256:abc',
    requiredSource: 'voice',
    expiresAt: 30_000,
    status: 'pending',
    decisionSource: null,
    decidedAt: null,
    executedAt: null,
    error: null,
    createdAt: 0,
    updatedAt: 0,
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

function makeHarness(
  options: {
    startError?: unknown
    audioError?: unknown
    subscribeEvent?: unknown
    beforeConnectResolve?: (handlers: VoiceRtcHandlers) => void
    connectGate?: Promise<void>
  } = {}
) {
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
      if (options.subscribeEvent !== undefined) {
        onEvent(options.subscribeEvent)
      }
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
    })),
    decidePendingAction: vi.fn(async (_actionId, decision) => ({
      action: makePendingAction({ status: decision === 'approved' ? 'approved' : 'denied' })
    })),
    respondProviderPrompt: vi.fn(async () => ({ ok: true as const }))
  }
  const rtc: VoiceRtcCall = {
    sessionId: 'moss-session-1',
    hangup: vi.fn(async () => ({ sessionId: 'moss-session-1', audioDurationMs: 4_000 })),
    resume: vi.fn(async () => {}),
    setOutputMuted: vi.fn(),
    sendEvent: vi.fn(() => true)
  }
  const openAudio = vi.fn(async () => {
    if (options.audioError) {
      throw options.audioError
    }
    return audio
  })
  const connect = vi.fn(async (input) => {
    rtcHandlers = input.handlers
    options.beforeConnectResolve?.(input.handlers)
    if (options.connectGate) {
      await options.connectGate
    }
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
      estimatedCostCny: 0.00625
    })

    harness.client.toggleMicMuted()
    expect(harness.track.enabled).toBe(false)
    expect(harness.client.getState().micMuted).toBe(true)
    harness.client.toggleOutputMuted()
    expect(harness.rtc.setOutputMuted).toHaveBeenCalledWith(true)
    expect(harness.client.getState().outputMuted).toBe(true)
  })

  it('stays active when the SDK reports active before connect resolves', async () => {
    const harness = makeHarness({
      beforeConnectResolve: (handlers) => handlers.onState('active')
    })
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    expect(harness.rtc.hangup).not.toHaveBeenCalled()
    expect(harness.client.getState()).toMatchObject({
      status: 'active',
      endReason: null
    })
    expect(harness.sent).toContainEqual({
      callId: 'call-1',
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-session-1' }
    })
  })

  it('keeps a canceled connecting call ended and hangs up the late RTC connection once', async () => {
    let releaseConnect: () => void = () => undefined
    const connectGate = new Promise<void>((resolve) => {
      releaseConnect = resolve
    })
    const harness = makeHarness({ connectGate })
    const start = harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    expect(harness.client.getState().status).toBe('connecting')

    await harness.client.hangup('user_hangup')
    expect(harness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'user_hangup'
    })
    harness.handlers().onState('active')
    expect(harness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'user_hangup'
    })

    releaseConnect()
    await start
    expect(harness.rtc.hangup).toHaveBeenCalledTimes(1)
    expect(harness.client.getState()).toMatchObject({
      status: 'ended',
      endReason: 'user_hangup'
    })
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

describe('VoiceCallClient pending actions', () => {
  it('tracks pending_action events, sends one MOSS readback, and clears resolved actions', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    const pending = makePendingAction({ requiredSource: 'voice', summary: 'Write notes.md' })
    harness.backendEvent({ type: 'pending_action', action: pending })
    expect(harness.client.getState().pendingAction).toEqual(pending)
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)
    expect(harness.rtc.sendEvent).toHaveBeenCalledWith({
      action: 'response.create',
      event_id: 'voice-readback-pending-1',
      response: {
        speech: '待确认操作：Write notes.md。请说“确认”或“取消”。',
        interrupt: true
      }
    })

    harness.backendEvent({ type: 'pending_action', action: pending })
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)

    harness.backendEvent({
      type: 'pending_action',
      action: makePendingAction({ status: 'executed', decisionSource: 'voice', executedAt: 20 })
    })
    expect(harness.client.getState().pendingAction).toBeNull()

    const uiPending = makePendingAction({
      id: 'pending-2',
      requiredSource: 'ui',
      risk: 'destructive',
      summary: 'Delete old worktree'
    })
    harness.backendEvent({ type: 'pending_action', action: uiPending })
    expect(harness.client.getState().pendingAction).toEqual(uiPending)
    expect(harness.rtc.sendEvent).toHaveBeenLastCalledWith({
      action: 'response.create',
      event_id: 'voice-readback-pending-2',
      response: {
        speech: '待确认操作：Delete old worktree。请在屏幕上点击确认或取消。',
        interrupt: true
      }
    })
    await harness.client.hangup('user_hangup')
    expect(harness.client.getState().pendingAction).toBeNull()
  })

  it('learns a pending action from the late subscribe snapshot and dedupes replay', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    const pending = makePendingAction({ summary: 'Restore worktree' })
    harness.backendEvent({
      type: 'ready',
      call: makeCall({ state: 'active' }),
      transcript: [],
      pendingAction: pending
    })
    expect(harness.client.getState().pendingAction).toEqual(pending)
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)
    harness.backendEvent({
      type: 'ready',
      call: makeCall({ state: 'active' }),
      transcript: [],
      pendingAction: pending
    })
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)
    harness.backendEvent({
      type: 'ready',
      call: makeCall({ state: 'active' }),
      transcript: [],
      pendingAction: null
    })
    expect(harness.client.getState().pendingAction).toBeNull()

    const resumed = makePendingAction({ id: 'pending-3', summary: 'Restore worktree' })
    harness.backendEvent({ type: 'pending_action', action: resumed })
    expect(harness.client.getState().pendingAction?.id).toBe('pending-3')
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(2)
  })

  it('prevents double submits for UI-tier decisions and surfaces backend errors', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    let resolveDecision: ((result: { action: VoicePendingAction }) => void) | null = null
    const pending = makePendingAction({
      id: 'pending-ui',
      requiredSource: 'ui',
      risk: 'destructive',
      summary: 'Delete worktree'
    })
    const decided = makePendingAction({
      ...pending,
      status: 'approved',
      decisionSource: 'ui',
      decidedAt: 20
    })
    vi.mocked(harness.rpc.decidePendingAction).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDecision = resolve
        })
    )
    harness.backendEvent({ type: 'pending_action', action: pending })
    const first = harness.client.decidePendingAction('approved')
    const second = harness.client.decidePendingAction('approved')
    await second
    expect(harness.rpc.decidePendingAction).toHaveBeenCalledTimes(1)
    expect(harness.rpc.decidePendingAction).toHaveBeenCalledWith('pending-ui', 'approved')
    expect(harness.client.getState().pendingDecision).toBe('approved')
    resolveDecision!({ action: decided })
    await first
    expect(harness.client.getState()).toMatchObject({
      pendingAction: null,
      pendingDecision: null,
      pendingError: null
    })

    const next = makePendingAction({ id: 'pending-ui-2', requiredSource: 'ui' })
    vi.mocked(harness.rpc.decidePendingAction).mockRejectedValueOnce({
      code: 'voice_action_expired'
    })
    harness.backendEvent({ type: 'pending_action', action: next })
    await harness.client.decidePendingAction('denied')
    expect(harness.client.getState()).toMatchObject({
      pendingAction: next,
      pendingDecision: null,
      pendingError: 'voice_action_expired'
    })
    harness.backendEvent({
      type: 'pending_action',
      action: makePendingAction({ id: 'pending-ui-2', status: 'expired' })
    })
    expect(harness.client.getState().pendingAction).toBeNull()
  })

  it('sends one readback after RTC activates when the subscribe snapshot already has a pending action', async () => {
    const pending = makePendingAction({ id: 'pending-early', summary: 'Restore worktree' })
    const harness = makeHarness({
      subscribeEvent: {
        type: 'ready',
        call: makeCall({ state: 'starting' }),
        transcript: [],
        pendingAction: pending
      }
    })
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    expect(harness.client.getState().pendingAction).toEqual(pending)
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)
    expect(harness.rtc.sendEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'response.create',
        event_id: 'voice-readback-pending-early'
      })
    )
  })

  it('retries a readback that the RTC channel did not accept when the call becomes active again', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    vi.mocked(harness.rtc.sendEvent).mockReturnValueOnce(false)
    const pending = makePendingAction({ id: 'pending-retry', summary: 'Write file' })
    harness.backendEvent({ type: 'pending_action', action: pending })
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)
    harness.handlers().onState('active')
    await flushAsync()
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(2)
  })

  it('does not let the screen approve voice-tier actions', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    const pending = makePendingAction({ id: 'pending-voice', requiredSource: 'voice' })
    harness.backendEvent({ type: 'pending_action', action: pending })
    await harness.client.decidePendingAction('approved')
    await harness.client.decidePendingAction('denied')
    expect(harness.rpc.decidePendingAction).not.toHaveBeenCalled()
    expect(harness.client.getState().pendingAction).toEqual(pending)
  })
})

describe('VoiceCallClient delegation bridge', () => {
  it('forwards SDK delegation frames to the backend and backend appends to MOSS', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    await flushAsync()
    const created = {
      kind: 'event',
      action: 'session.delegation.created',
      data: {
        delegation: { id: 'del-1', target: 'client' },
        objective: 'Inspect build',
        purpose: 'task',
        context: []
      }
    }
    harness.handlers().onEvent(created)
    harness.handlers().onEvent(created)
    await flushAsync()
    expect(harness.sent.filter((entry) => entry.event.kind === 'delegation_created')).toEqual([
      {
        callId: 'call-1',
        seq: 1,
        event: {
          kind: 'delegation_created',
          delegation: {
            delegationId: 'del-1',
            objective: 'Inspect build',
            purpose: 'task',
            context: []
          }
        }
      }
    ])
    const append = buildVoiceDelegationAppendEvent({
      delegationId: 'del-1',
      kind: 'commentary',
      status: 'completed',
      content: 'Build is green'
    })!
    harness.backendEvent({ type: 'delegation_append', callId: 'call-1', event: append })
    harness.backendEvent({ type: 'delegation_append', callId: 'call-1', event: append })
    expect(harness.rtc.sendEvent).toHaveBeenCalledTimes(1)
    expect(harness.rtc.sendEvent).toHaveBeenCalledWith(append)
    harness.handlers().onEvent({
      kind: 'event',
      action: 'session.commentary.appended',
      data: { client_event_id: append.event_id, delegation_id: 'del-1' }
    })
    await flushAsync()
    expect(harness.sent.at(-1)).toEqual({
      callId: 'call-1',
      seq: 2,
      event: {
        kind: 'delegation_ack',
        ack: {
          action: 'session.commentary.appended',
          clientEventId: append.event_id,
          delegationId: 'del-1'
        }
      }
    })
    harness.handlers().onEvent({
      kind: 'event',
      action: 'session.delegation.cancelled',
      data: { delegation_id: 'del-1' }
    })
    await flushAsync()
    expect(harness.sent.at(-1)?.event).toEqual({
      kind: 'delegation_cancelled',
      cancellation: { delegationId: 'del-1' }
    })
  })
})

function providerPrompt(): VoiceProviderPrompt {
  return {
    kind: 'approval',
    callId: 'call-1',
    itemId: 'approval-1',
    revision: 2,
    delegationId: 'del-1',
    status: 'pending',
    title: 'Run shell command',
    detail: 'git status',
    options: [{ id: 'allow', label: 'Allow' }]
  }
}

describe('VoiceCallClient provider prompts', () => {
  it('tracks ready/event prompts, answers through RPC, and clears on hangup or end', async () => {
    const harness = makeHarness()
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    const prompt = providerPrompt()
    harness.backendEvent({
      type: 'provider_prompt',
      callId: 'call-1',
      prompt,
      prompts: [prompt]
    })
    expect(harness.client.getState().providerPrompts).toEqual([prompt])

    await harness.client.respondToProviderPrompt(prompt, { kind: 'approval', optionId: 'allow' })
    expect(harness.rpc.respondProviderPrompt).toHaveBeenCalledWith('call-1', {
      itemId: 'approval-1',
      expectedRevision: 2,
      kind: 'approval',
      optionId: 'allow'
    })
    expect(harness.client.getState().promptInFlight).toBeNull()
    expect(harness.client.getState().providerPrompts).toEqual([prompt])

    vi.mocked(harness.rpc.respondProviderPrompt).mockRejectedValueOnce(
      Object.assign(new Error('stale'), { code: 'voice_prompt_stale' })
    )
    await harness.client.respondToProviderPrompt(prompt, { kind: 'approval', optionId: 'allow' })
    expect(harness.client.getState().promptError).toEqual({
      itemId: 'approval-1',
      revision: 2,
      kind: 'approval',
      code: 'voice_prompt_stale'
    })

    harness.backendEvent({ type: 'provider_prompt', callId: 'call-1', prompt: null, prompts: [] })
    expect(harness.client.getState().providerPrompts).toEqual([])
    expect(harness.client.getState().promptError).toBeNull()

    harness.backendEvent({
      type: 'provider_prompt',
      callId: 'call-1',
      prompt,
      prompts: [prompt]
    })
    await harness.client.hangup('user_hangup')
    expect(harness.client.getState().providerPrompts).toEqual([])
    expect(harness.client.getState().promptInFlight).toBeNull()
    expect(harness.client.getState().promptError).toBeNull()
  })

  it('includes ready-snapshot prompts and clears them on backend ended events', async () => {
    const prompt = providerPrompt()
    const harness = makeHarness({
      subscribeEvent: {
        type: 'ready',
        call: makeCall({ state: 'active' }),
        transcript: [],
        pendingAction: null,
        providerPrompts: [prompt],
        providerPrompt: prompt
      }
    })
    await harness.client.startCall({ id: 'bot-1', name: 'Atlas' })
    expect(harness.client.getState().providerPrompts).toEqual([prompt])
    harness.backendEvent({
      type: 'ended',
      call: makeCall({ state: 'ended', endedAt: 10, endReason: 'user_hangup' })
    })
    expect(harness.client.getState().providerPrompts).toEqual([])
  })
})
