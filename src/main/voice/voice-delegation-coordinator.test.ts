import { describe, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { VoiceCallServerEvent } from '../../shared/realtime-voice/voice-call-types'
import type {
  VoiceDelegationAppendEvent,
  VoiceDelegationRequest
} from '../../shared/realtime-voice/voice-delegation-protocol'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore } from './voice-call-store'
import { FakeMossRealtimeAdapter } from './fake-moss-realtime-adapter'
import { MossGrantBroker } from './moss-grant-broker'
import type {
  VoiceDelegationDriver,
  VoiceDelegationDriverInput,
  VoiceDelegationDriverResult
} from './voice-delegation-driver-types'
import { buildVoiceDelegationAppendEvent } from '../../shared/realtime-voice/voice-delegation-protocol'

const BOT = { id: 'bot-1', hostId: 'local' as const, name: 'Atlas', paused: false }
const SETTINGS = {
  enabled: true,
  model: 'moss-live-1.1',
  defaultMaxDurationMinutes: 15,
  defaultMaxCostCny: 5,
  cnyPerMinute: 0.5
}
const VOICE_SESSION = '11111111-1111-4111-8111-111111111111'

const flushAsync = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve()
  }
}

function request(overrides: Partial<VoiceDelegationRequest> = {}): VoiceDelegationRequest {
  return {
    delegationId: 'del-1',
    objective: 'Inspect the failing build',
    purpose: 'task',
    context: [{ role: 'user', content: 'The build is red' }],
    ...overrides
  }
}

function makeDriver() {
  const calls: {
    input: VoiceDelegationDriverInput
    resolve: (result: VoiceDelegationDriverResult) => void
    reject: (error: unknown) => void
    cancel: ReturnType<typeof vi.fn>
    dispose: ReturnType<typeof vi.fn>
  }[] = []
  const driver: VoiceDelegationDriver = {
    start: vi.fn(async (input) => {
      let resolve!: (result: VoiceDelegationDriverResult) => void
      let reject!: (error: unknown) => void
      const result = new Promise<VoiceDelegationDriverResult>((res, rej) => {
        resolve = res
        reject = rej
      })
      const record = {
        input,
        resolve,
        reject,
        cancel: vi.fn(async () => {}),
        dispose: vi.fn()
      }
      calls.push(record)
      return { result, cancel: record.cancel, dispose: record.dispose }
    })
  }
  return { driver, calls }
}

function setup(
  driver: VoiceDelegationDriver,
  options: { timeoutMs?: number; maxQueue?: number } = {}
) {
  const store = VoiceCallStore.open(':memory:')
  let nowMs = 1_000
  const timers = new Map<number, { at: number; cb: () => void }>()
  let nextTimer = 1
  const setTimer = (cb: () => void, ms: number): ReturnType<typeof setTimeout> => {
    const id = nextTimer++
    timers.set(id, { at: nowMs + ms, cb })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake handles only go back to clearTimer.
    return id as unknown as ReturnType<typeof setTimeout>
  }
  const clearTimer = (handle: ReturnType<typeof setTimeout>): void => {
    timers.delete(Number(handle))
  }
  const advance = (ms: number): void => {
    nowMs += ms
    for (;;) {
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= nowMs)
        .sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) {
        break
      }
      timers.delete(due[0])
      due[1].cb()
    }
  }
  const broker = new MossGrantBroker({
    port: new FakeMossRealtimeAdapter({ now: () => nowMs }),
    resolveApiKey: async () => ({ apiKey: 'test-key', source: 'saved' as const })
  })
  const service = new VoiceCallService({
    store,
    broker,
    now: () => nowMs,
    platform: 'darwin',
    rendererEndGraceMs: 10_000,
    setTimer,
    clearTimer,
    delegationDriver: driver,
    ...(options.timeoutMs !== undefined ? { delegationTimeoutMs: options.timeoutMs } : {}),
    ...(options.maxQueue !== undefined ? { delegationMaxQueue: options.maxQueue } : {})
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake driver only carries the runtime reference through.
  service.bindRuntime({ bots: { list: () => [BOT] } } as unknown as OrcaRuntimeService)
  const events: VoiceCallServerEvent[] = []
  const start = async (botId = BOT.id, voiceSessionId = VOICE_SESSION) => {
    const started = await service.startCall({
      bot: { ...BOT, id: botId },
      settings: SETTINGS,
      createVoiceSession: async () => voiceSessionId
    })
    const callId = started.call.callId
    service.subscribe(callId, (event) => events.push(event))
    service.handleEvent({
      callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-1' }
    })
    return { callId, call: started.call, voiceSessionId }
  }
  const create = (callId: string, req: VoiceDelegationRequest, seq = 1) => {
    service.handleEvent({
      callId,
      seq,
      event: { kind: 'delegation_created', delegation: req }
    })
  }
  const appends = (): VoiceDelegationAppendEvent[] =>
    events.flatMap((event) => (event.type === 'delegation_append' ? [event.event] : []))
  return { store, service, events, appends, start, create, advance }
}

function cleanup(ctx: ReturnType<typeof setup>): void {
  ctx.service.dispose()
  ctx.store.dispose()
}

describe('VoiceDelegationCoordinator', () => {
  it('starts a turn in the voice session, emits progress, and publishes the completed result once', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver)
    const { callId, voiceSessionId } = await ctx.start()
    const expected = buildVoiceDelegationAppendEvent({
      delegationId: 'del-1',
      kind: 'thinking',
      status: 'in_progress',
      content: 'Working on the delegated task.',
      sequence: 0
    })
    const req = request()
    ctx.create(callId, req)
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(1)
    expect(calls[0]?.input).toMatchObject({
      call: { callId, voiceSessionId },
      request: req
    })
    expect(ctx.appends()).toEqual([expected])
    expect(ctx.appends()[0]?.delegation_id).toBe('del-1')

    calls[0]!.input.onProgress('Checking the build output')
    calls[0]!.input.onProgress('Checking the build output')
    await flushAsync()
    const progressEvents = ctx.appends().filter((event) => event.status === 'in_progress')
    expect(progressEvents).toHaveLength(2)
    expect(progressEvents[1]).toMatchObject({
      action: 'session.thinking.append',
      content: 'Checking the build output'
    })
    expect(progressEvents[1]?.event_id).not.toBe(progressEvents[0]?.event_id)

    ctx.create(callId, req, 2)
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(1)

    calls[0]!.resolve({ status: 'completed', result: 'Build is green.' })
    await flushAsync()
    expect(ctx.appends().at(-1)).toMatchObject({
      action: 'session.commentary.append',
      delegation_id: 'del-1',
      content: 'Build is green.',
      status: 'completed'
    })
    const history = ctx.service.readThread(BOT.id, voiceSessionId)
    const transcript = history.calls[0]!.transcript
    expect(transcript.filter((event) => event.speaker === 'delegation')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          delegationId: 'del-1',
          text: 'Delegation started: Inspect the failing build'
        }),
        expect.objectContaining({ text: 'Delegation progress: Checking the build output' }),
        expect.objectContaining({ text: 'Delegation completed: Build is green.' })
      ])
    )
    expect(JSON.stringify(transcript)).not.toContain('test-key')
    expect(calls[0]!.dispose).toHaveBeenCalled()
    cleanup(ctx)
  })

  it('emits failed commentary on failure and queues sequential delegations without overlapping', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver)
    const { callId } = await ctx.start()
    ctx.create(callId, request({ delegationId: 'del-1', objective: 'First task' }))
    ctx.create(callId, request({ delegationId: 'del-2', objective: 'Second task' }), 2)
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(1)
    expect(calls[0]?.input.request.delegationId).toBe('del-1')

    calls[0]!.resolve({ status: 'failed', error: 'Provider unavailable' })
    await flushAsync()
    expect(ctx.appends()).toContainEqual(
      expect.objectContaining({
        action: 'session.commentary.append',
        delegation_id: 'del-1',
        status: 'failed'
      })
    )
    expect(ctx.appends()).toContainEqual(
      expect.objectContaining({
        delegation_id: 'del-1',
        status: 'failed',
        content: 'Delegation failed: Provider unavailable'
      })
    )
    expect(driver.start).toHaveBeenCalledTimes(2)
    expect(calls[1]?.input.request.delegationId).toBe('del-2')

    calls[1]!.resolve({ status: 'completed', result: 'Second done' })
    await flushAsync()
    expect(ctx.appends().at(-1)).toMatchObject({
      delegation_id: 'del-2',
      content: 'Second done',
      status: 'completed'
    })
    cleanup(ctx)
  })

  it('dedupes repeated delegation ids and rejects a full queue deterministically', async () => {
    const { driver } = makeDriver()
    const ctx = setup(driver, { maxQueue: 1 })
    const { callId } = await ctx.start()
    ctx.create(callId, request({ delegationId: 'del-1' }))
    ctx.create(callId, request({ delegationId: 'del-2' }), 2)
    ctx.create(callId, request({ delegationId: 'del-3' }), 3)
    ctx.create(callId, request({ delegationId: 'del-1', objective: 'Changed objective' }), 4)
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(1)
    expect(ctx.appends()).toContainEqual(
      expect.objectContaining({
        delegation_id: 'del-3',
        status: 'failed',
        content: 'Delegation failed: The delegated task queue is full.'
      })
    )
    const transcript = ctx.service.readThread(BOT.id, VOICE_SESSION).calls[0]!.transcript
    expect(
      transcript.filter(
        (event) =>
          event.delegationId === 'del-1' &&
          event.text === 'Delegation started: Inspect the failing build'
      )
    ).toHaveLength(1)
    cleanup(ctx)
  })

  it('cancels a running delegation, ignores late results, and skips cancelled queued entries', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver)
    const { callId, voiceSessionId } = await ctx.start()
    ctx.create(callId, request({ delegationId: 'del-1' }))
    ctx.create(callId, request({ delegationId: 'del-2' }), 2)
    await flushAsync()
    ctx.service.handleEvent({
      callId,
      seq: 3,
      event: {
        kind: 'delegation_cancelled',
        cancellation: { delegationId: 'del-2', reason: 'user_cancelled' }
      }
    })
    ctx.service.handleEvent({
      callId,
      seq: 4,
      event: {
        kind: 'delegation_cancelled',
        cancellation: { delegationId: 'del-1' }
      }
    })
    expect(calls[0]!.cancel).toHaveBeenCalledWith('cancelled')
    const eventsAfterCancel = ctx.appends().length
    calls[0]!.resolve({ status: 'completed', result: 'Too late' })
    await flushAsync()
    expect(ctx.appends()).toHaveLength(eventsAfterCancel)
    expect(ctx.appends().some((event) => event.content === 'Too late')).toBe(false)
    expect(driver.start).toHaveBeenCalledTimes(1)
    const transcript = ctx.service.readThread(BOT.id, voiceSessionId).calls[0]!.transcript
    expect(transcript).toContainEqual(
      expect.objectContaining({ text: 'Delegation cancelled: user_cancelled' })
    )
    cleanup(ctx)
  })

  it('continues active and queued delegations after call end without emitting MOSS frames', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver)
    const { callId, voiceSessionId } = await ctx.start()
    ctx.create(callId, request({ delegationId: 'del-1', objective: 'First task' }))
    ctx.create(callId, request({ delegationId: 'del-2', objective: 'Second task' }), 2)
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(1)
    const beforeEnd = ctx.appends().length
    await ctx.service.endCall({ callId })
    ctx.service.handleEvent({
      callId,
      seq: 3,
      event: { kind: 'closed', reason: 'user_hangup' }
    })
    expect(ctx.store.getCall(callId)).toMatchObject({ state: 'ended', endReason: 'user_hangup' })
    expect(calls[0]!.cancel).not.toHaveBeenCalled()

    calls[0]!.input.onProgress('Still checking after hangup')
    calls[0]!.resolve({ status: 'completed', result: 'First task delivered.' })
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(2)
    expect(calls[0]!.cancel).not.toHaveBeenCalled()
    expect(ctx.appends()).toHaveLength(beforeEnd)

    calls[1]!.input.onProgress('Second task progress after hangup')
    calls[1]!.resolve({ status: 'completed', result: 'Second task delivered.' })
    await flushAsync()
    expect(ctx.appends()).toHaveLength(beforeEnd)
    const transcript = ctx.service.readThread(BOT.id, voiceSessionId).calls[0]!.transcript
    expect(transcript).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          delegationId: 'del-1',
          text: 'Delegation progress: Still checking after hangup'
        }),
        expect.objectContaining({
          delegationId: 'del-1',
          text: 'Delegation completed: First task delivered.'
        }),
        expect.objectContaining({
          delegationId: 'del-2',
          text: 'Delegation progress: Second task progress after hangup'
        }),
        expect.objectContaining({
          delegationId: 'del-2',
          text: 'Delegation completed: Second task delivered.'
        })
      ])
    )
    cleanup(ctx)
  })

  it('accepts a delegation arriving while the call is ending and runs it without MOSS frames', async () => {
    const { driver } = makeDriver()
    const ctx = setup(driver)
    const { callId, voiceSessionId } = await ctx.start()
    await ctx.service.endCall({ callId })
    ctx.create(callId, request({ delegationId: 'del-late' }))
    await flushAsync()
    expect(driver.start).toHaveBeenCalledTimes(1)
    expect(ctx.appends()).toHaveLength(0)
    expect(ctx.service.readThread(BOT.id, voiceSessionId).calls[0]!.transcript).toContainEqual(
      expect.objectContaining({ text: 'Delegation started: Inspect the failing build' })
    )
    cleanup(ctx)
  })

  it('cancels active and queued delegations when the voice thread is deleted after call end', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver)
    const { callId, voiceSessionId } = await ctx.start()
    ctx.create(callId, request({ delegationId: 'del-1' }))
    ctx.create(callId, request({ delegationId: 'del-2' }), 2)
    await flushAsync()
    await ctx.service.endCall({ callId })
    ctx.service.handleEvent({
      callId,
      seq: 3,
      event: { kind: 'closed', reason: 'user_hangup' }
    })
    expect(calls[0]!.cancel).not.toHaveBeenCalled()

    expect(await ctx.service.deleteVoiceThread(voiceSessionId)).toBe(1)
    expect(calls[0]!.cancel).toHaveBeenCalledWith('call_deleted')
    expect(ctx.store.getCall(callId)).toBeNull()
    const eventsAfterDelete = ctx.appends().length
    calls[0]!.resolve({ status: 'completed', result: 'Late after delete' })
    await flushAsync()
    expect(ctx.appends()).toHaveLength(eventsAfterDelete)
    cleanup(ctx)
  })

  it('cancels active and queued delegations when the bot is deleted after call end', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver)
    const { callId } = await ctx.start()
    ctx.create(callId, request({ delegationId: 'del-1' }))
    ctx.create(callId, request({ delegationId: 'del-2' }), 2)
    await flushAsync()
    await ctx.service.endCall({ callId })
    ctx.service.handleEvent({
      callId,
      seq: 3,
      event: { kind: 'closed', reason: 'user_hangup' }
    })
    expect(await ctx.service.deleteCallsForBot(BOT.id)).toBe(1)
    expect(calls[0]!.cancel).toHaveBeenCalledWith('bot_deleted')
    expect(ctx.store.getCall(callId)).toBeNull()
    cleanup(ctx)
  })

  it('fails and cancels a delegation that exceeds its execution deadline', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver, { timeoutMs: 1_000 })
    const { callId, voiceSessionId } = await ctx.start()
    ctx.create(callId, request())
    await flushAsync()
    ctx.advance(1_000)
    await flushAsync()
    expect(calls[0]!.cancel).toHaveBeenCalledWith('timeout')
    expect(ctx.appends().at(-1)).toMatchObject({
      action: 'session.commentary.append',
      status: 'failed',
      content: 'Delegation failed: The delegated task timed out.'
    })
    expect(ctx.service.readThread(BOT.id, voiceSessionId).calls[0]!.transcript).toContainEqual(
      expect.objectContaining({ text: 'Delegation failed: The delegated task timed out.' })
    )
    cleanup(ctx)
  })

  it('cancels active delegations and clears deadlines on service shutdown', async () => {
    const { driver, calls } = makeDriver()
    const ctx = setup(driver, { timeoutMs: 1_000 })
    const { callId } = await ctx.start()
    ctx.create(callId, request())
    await flushAsync()
    const before = ctx.appends().length
    ctx.service.shutdown('app_quit')
    expect(calls[0]!.cancel).toHaveBeenCalledWith('app_quit')
    expect(ctx.store.getCall(callId)).toMatchObject({
      state: 'ended',
      endReason: 'app_quit'
    })
    ctx.advance(1_000)
    calls[0]!.resolve({ status: 'completed', result: 'Late result' })
    await flushAsync()
    expect(ctx.appends()).toHaveLength(before)
    cleanup(ctx)
  })

  it('emits failed commentary when the driver rejects before starting', async () => {
    const driver: VoiceDelegationDriver = {
      start: vi.fn(async () => {
        throw new Error('Provider failed to start')
      })
    }
    const ctx = setup(driver)
    const { callId } = await ctx.start()
    ctx.create(callId, request())
    await flushAsync()
    expect(ctx.appends()).toContainEqual(
      expect.objectContaining({
        action: 'session.commentary.append',
        status: 'failed',
        content: 'Delegation failed: Provider failed to start'
      })
    )
    cleanup(ctx)
  })

  it('records a failed delegation when the voice runtime is unavailable', async () => {
    const { driver } = makeDriver()
    const store = VoiceCallStore.open(':memory:')
    const broker = new MossGrantBroker({
      port: new FakeMossRealtimeAdapter(),
      resolveApiKey: async () => ({ apiKey: 'test-key', source: 'saved' as const })
    })
    const service = new VoiceCallService({
      store,
      broker,
      now: () => 1_000,
      platform: 'darwin',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this test never advances delegated timeout timers.
      setTimer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {},
      delegationDriver: driver
    })
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => VOICE_SESSION
    })
    const events: unknown[] = []
    service.subscribe(started.call.callId, (event) => events.push(event))
    service.handleEvent({
      callId: started.call.callId,
      seq: 1,
      event: { kind: 'delegation_created', delegation: request() }
    })
    expect(events).toContainEqual({
      type: 'delegation_append',
      callId: started.call.callId,
      event: expect.objectContaining({
        status: 'failed',
        content: 'Delegation failed: The voice runtime is unavailable.'
      })
    })
    expect(driver.start).not.toHaveBeenCalled()
    service.dispose()
    store.dispose()
  })
})
