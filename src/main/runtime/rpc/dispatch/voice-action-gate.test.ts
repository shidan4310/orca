import { afterEach, describe, expect, it } from 'vitest'
import * as z from 'zod'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { FakeMossRealtimeAdapter } from '../../../voice/fake-moss-realtime-adapter'
import { MossGrantBroker } from '../../../voice/moss-grant-broker'
import { VoiceCallService } from '../../../voice/voice-call-service'
import { VoiceCallError } from '../../../voice/voice-call-error'
import { VoiceCallStore } from '../../../voice/voice-call-store'
import type { VoiceCallServerEvent } from '../../../../shared/realtime-voice/voice-call-types'
import { defineMethod } from '../core'
import { LOCAL_CLI_RPC_CALLER } from '../callers/rpc-caller-identity'
import { RpcDispatcher } from '../dispatcher'

const VSESSION = '11111111-1111-4111-8111-111111111111'
const BOT = { id: 'bot-1', hostId: 'local' as const, name: 'Atlas', paused: false }
const SETTINGS = {
  enabled: true,
  model: 'moss-live-1.1',
  defaultMaxDurationMinutes: 15,
  defaultMaxCostCny: 5,
  cnyPerMinute: 0.5
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

function setup() {
  const store = VoiceCallStore.open(':memory:')
  let nowMs = 1_000_000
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
    resolveApiKey: async () => ({ apiKey: 'unit-test-key', source: 'saved' as const })
  })
  const service = new VoiceCallService({
    store,
    broker,
    now: () => nowMs,
    platform: 'darwin',
    rendererEndGraceMs: 10_000,
    setTimer,
    clearTimer
  })
  const events: VoiceCallServerEvent[] = []
  const calls: number[] = []
  return { store, service, advance, events, calls }
}

function method(name: string, calls: number[], result: unknown = { ok: true }) {
  return defineMethod({
    name,
    permission: 'workspace',
    share: 'not-shared',
    params: z.record(z.string(), z.unknown()),
    handler: () => {
      calls.push(1)
      return result
    }
  })
}

function dispatcherFor(service: VoiceCallService, methods: ReturnType<typeof method>[]) {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: dispatcher reads only runtime id and optional hooks here.
  const runtime = { getRuntimeId: () => 'runtime-test' } as unknown as OrcaRuntimeService
  return new RpcDispatcher({ runtime, methods, voiceActionGate: service.actionGate })
}

async function startActiveCall(service: VoiceCallService, botId = BOT.id, sessionId = VSESSION) {
  const started = await service.startCall({
    bot: { ...BOT, id: botId },
    settings: SETTINGS,
    createVoiceSession: async () => sessionId
  })
  const callId = started.call.callId
  service.handleEvent({
    callId,
    seq: 0,
    event: { kind: 'state', state: 'active', mossSessionId: 'moss-session-1' }
  })
  return callId
}

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
})

function track(ctx: ReturnType<typeof setup>) {
  cleanup = () => {
    ctx.service.dispose()
    ctx.store.dispose()
  }
  return ctx
}

async function waitForPending(ctx: ReturnType<typeof setup>, callId: string) {
  for (let i = 0; i < 20; i++) {
    const row = ctx.store.getOpenPendingActionForCall(callId)
    if (row) {
      return row
    }
    await flush()
  }
  throw new Error('pending action was not created')
}

describe('VoiceActionGate through the RPC dispatcher', () => {
  it('leaves non-voice callers alone, allows reads and direct work, and denies external sends', async () => {
    const ctx = track(setup())
    const callId = await startActiveCall(ctx.service)
    const dispatcher = dispatcherFor(ctx.service, [
      method('files.delete', ctx.calls),
      method('worktree.create', ctx.calls),
      method('worktree.list', ctx.calls),
      method('connector.slackMirror.post', ctx.calls)
    ])

    const nonVoice = await dispatcher.dispatch(
      { id: '1', authToken: '', method: 'files.delete', params: { path: 'old.txt' } },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    expect(nonVoice).toMatchObject({ ok: true })
    expect(ctx.calls).toHaveLength(1)
    expect(ctx.store.listActionAudit(callId)).toEqual([])

    const voiceDirect = await dispatcher.dispatch(
      {
        id: '2',
        authToken: '',
        method: 'worktree.create',
        params: { name: 'voice-wt' },
        orchestrationCompatibilityEvidence: { agentSessionId: VSESSION }
      },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    expect(voiceDirect).toMatchObject({ ok: true })
    expect(ctx.calls).toHaveLength(2)
    expect(ctx.store.getOpenPendingActionForCall(callId)).toBeNull()
    expect(ctx.store.listActionAudit(callId)).toContainEqual(
      expect.objectContaining({ kind: 'worktree.create', outcome: 'allowed', source: null })
    )

    const voiceRead = await dispatcher.dispatch(
      {
        id: '3',
        authToken: '',
        method: 'worktree.list',
        params: {},
        orchestrationCompatibilityEvidence: { agentSessionId: VSESSION }
      },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    expect(voiceRead).toMatchObject({ ok: true })
    expect(ctx.store.listActionAudit(callId)).toContainEqual(
      expect.objectContaining({ kind: 'worktree.list', outcome: 'allowed', risk: 'read' })
    )

    const denied = await dispatcher.dispatch(
      {
        id: '4',
        authToken: '',
        method: 'connector.slackMirror.post',
        params: { text: 'secret message' },
        orchestrationCompatibilityEvidence: { agentSessionId: VSESSION }
      },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    expect(denied).toMatchObject({
      ok: false,
      error: { code: 'voice_action_external_denied' }
    })
    expect(ctx.calls).toHaveLength(3)
    expect(ctx.store.listActionAudit(callId)).toContainEqual(
      expect.objectContaining({
        kind: 'connector.slackMirror.post',
        outcome: 'refused',
        error: 'voice_action_external_denied'
      })
    )
    expect(JSON.stringify(ctx.store.listActionAudit(callId))).not.toContain('secret message')
  })

  it('holds a voice-confirm action until explicit confirmation, executes once, and ignores backchannels', async () => {
    const ctx = track(setup())
    const callId = await startActiveCall(ctx.service)
    ctx.service.subscribe(callId, (event) => ctx.events.push(event))
    const dispatcher = dispatcherFor(ctx.service, [
      method('files.write', ctx.calls, { written: true })
    ])
    const pendingResponse = dispatcher.dispatch(
      {
        id: 'write',
        authToken: '',
        method: 'files.write',
        params: { path: 'notes.md', text: 'top-secret-text' },
        orchestrationCompatibilityEvidence: { agentSessionId: VSESSION }
      },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    const pending = await waitForPending(ctx, callId)
    expect(ctx.calls).toHaveLength(0)
    expect(pending).toMatchObject({
      kind: 'files.write',
      status: 'pending',
      requiredSource: 'voice'
    })
    expect(pending.summary).not.toContain('top-secret-text')
    expect(JSON.stringify(pending)).not.toContain('top-secret-text')
    expect(ctx.events.some((event) => event.type === 'pending_action')).toBe(true)

    let wrongSource: string | null = null
    try {
      ctx.service.decidePendingAction(pending.id, 'approved')
    } catch (error) {
      wrongSource = error instanceof VoiceCallError ? error.code : null
    }
    expect(wrongSource).toBe('voice_action_wrong_source')
    expect(ctx.store.getPendingAction(pending.id)?.status).toBe('pending')
    expect(ctx.calls).toHaveLength(0)

    let seq = 1
    for (const text of ['好', '可以', '不确认']) {
      ctx.service.handleEvent({
        callId,
        seq: seq++,
        event: { kind: 'transcript', speaker: 'user', text, final: true }
      })
    }
    await flush()
    expect(ctx.calls).toHaveLength(0)
    expect(ctx.store.getPendingAction(pending.id)?.status).toBe('pending')

    ctx.service.handleEvent({
      callId,
      seq: seq++,
      event: { kind: 'transcript', speaker: 'user', text: '确认！', final: true }
    })
    const response = await pendingResponse
    expect(response).toMatchObject({ ok: true, result: { written: true } })
    expect(ctx.calls).toHaveLength(1)
    expect(ctx.store.getPendingAction(pending.id)).toMatchObject({
      status: 'executed',
      decisionSource: 'voice'
    })
    const audit = ctx.store.listActionAudit(callId)
    expect(audit.map((entry) => entry.outcome)).toEqual([
      'pending',
      'refused',
      'approved',
      'executed'
    ])
    expect(JSON.stringify(audit)).not.toContain('top-secret-text')

    ctx.service.handleEvent({
      callId,
      seq: seq++,
      event: { kind: 'transcript', speaker: 'user', text: '确认', final: true }
    })
    await flush()
    expect(ctx.calls).toHaveLength(1)
  })

  it('cancels, expires, and rejects a second concurrent pending action', async () => {
    const ctx = track(setup())
    const callId = await startActiveCall(ctx.service)
    const dispatcher = dispatcherFor(ctx.service, [
      method('files.write', ctx.calls),
      method('worktree.restore', ctx.calls)
    ])
    const req = (id: string, name: string) =>
      dispatcher.dispatch(
        {
          id,
          authToken: '',
          method: name,
          params: { path: 'x' },
          orchestrationCompatibilityEvidence: { agentSessionId: VSESSION }
        },
        { caller: LOCAL_CLI_RPC_CALLER }
      )

    const first = req('first', 'files.write')
    const pending = await waitForPending(ctx, callId)
    const busy = await req('second', 'worktree.restore')
    expect(busy).toMatchObject({ ok: false, error: { code: 'voice_action_pending' } })
    expect(ctx.calls).toHaveLength(0)

    ctx.service.handleEvent({
      callId,
      seq: 1,
      event: { kind: 'transcript', speaker: 'user', text: '取消', final: true }
    })
    expect(await first).toMatchObject({ ok: false, error: { code: 'voice_action_denied' } })
    expect(ctx.calls).toHaveLength(0)
    expect(ctx.store.getPendingAction(pending.id)).toMatchObject({
      status: 'denied',
      decisionSource: 'voice'
    })

    const expiring = req('expiring', 'files.write')
    const next = await waitForPending(ctx, callId)
    ctx.advance(60_000)
    expect(await expiring).toMatchObject({ ok: false, error: { code: 'voice_action_expired' } })
    expect(ctx.store.getPendingAction(next.id)?.status).toBe('expired')
    expect(ctx.calls).toHaveLength(0)
  })

  it('requires UI approval for destructive actions and rejects voice confirmation', async () => {
    const ctx = track(setup())
    const callId = await startActiveCall(ctx.service)
    const dispatcher = dispatcherFor(ctx.service, [method('files.delete', ctx.calls)])
    const request = (id: string) =>
      dispatcher.dispatch(
        {
          id,
          authToken: '',
          method: 'files.delete',
          params: { path: 'important.md' },
          orchestrationCompatibilityEvidence: { agentSessionId: VSESSION }
        },
        { caller: LOCAL_CLI_RPC_CALLER }
      )
    const first = request('delete-1')
    const pending = await waitForPending(ctx, callId)
    expect(pending).toMatchObject({ risk: 'destructive', requiredSource: 'ui' })
    ctx.service.handleEvent({
      callId,
      seq: 1,
      event: { kind: 'transcript', speaker: 'user', text: '确认', final: true }
    })
    await flush()
    expect(ctx.calls).toHaveLength(0)
    expect(ctx.store.getPendingAction(pending.id)?.status).toBe('pending')

    ctx.service.decidePendingAction(pending.id, 'approved')
    expect(await first).toMatchObject({ ok: true })
    expect(ctx.calls).toHaveLength(1)
    expect(ctx.store.getPendingAction(pending.id)).toMatchObject({
      status: 'executed',
      decisionSource: 'ui'
    })

    const second = request('delete-2')
    const denied = await waitForPending(ctx, callId)
    ctx.service.decidePendingAction(denied.id, 'denied')
    expect(await second).toMatchObject({ ok: false, error: { code: 'voice_action_denied' } })
    expect(ctx.calls).toHaveLength(1)
    expect(ctx.store.getPendingAction(denied.id)).toMatchObject({
      status: 'denied',
      decisionSource: 'ui'
    })
  })

  it('expires a held action when the call ends or the voice thread is deleted', async () => {
    const ctx = track(setup())
    const callId = await startActiveCall(ctx.service)
    const dispatcher = dispatcherFor(ctx.service, [method('files.write', ctx.calls)])
    const req = (id: string, sessionId: string) =>
      dispatcher.dispatch(
        {
          id,
          authToken: '',
          method: 'files.write',
          params: { path: 'x' },
          orchestrationCompatibilityEvidence: { agentSessionId: sessionId }
        },
        { caller: LOCAL_CLI_RPC_CALLER }
      )
    const held = req('held', VSESSION)
    const pending = await waitForPending(ctx, callId)
    await ctx.service.endCall({ callId })
    expect(await held).toMatchObject({ ok: false, error: { code: 'voice_action_expired' } })
    expect(ctx.calls).toHaveLength(0)
    expect(ctx.store.getPendingAction(pending.id)?.status).toBe('expired')
    expect(ctx.store.listActionAudit(callId)).toContainEqual(
      expect.objectContaining({ outcome: 'expired', pendingActionId: pending.id })
    )

    const secondSession = '22222222-2222-4222-8222-222222222222'
    ctx.service.handleEvent({
      callId,
      seq: 2,
      event: { kind: 'closed', reason: 'user_hangup' }
    })
    const secondCallId = await startActiveCall(ctx.service, 'bot-2', secondSession)
    const deleting = req('deleting', secondSession)
    const secondPending = await waitForPending(ctx, secondCallId)
    await ctx.service.deleteVoiceThread(secondSession)
    expect(await deleting).toMatchObject({ ok: false, error: { code: 'voice_action_expired' } })
    expect(ctx.calls).toHaveLength(0)
    expect(ctx.store.getPendingAction(secondPending.id)).toBeNull()
    expect(ctx.store.getCall(secondCallId)).toBeNull()
  })
})
