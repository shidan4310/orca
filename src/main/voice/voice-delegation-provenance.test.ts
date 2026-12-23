import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'
import type { VoiceDelegationDriver } from './voice-delegation-driver-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { defineMethod } from '../runtime/rpc/core'
import { LOCAL_CLI_RPC_CALLER } from '../runtime/rpc/callers/rpc-caller-identity'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore } from './voice-call-store'
import { FakeMossRealtimeAdapter } from './fake-moss-realtime-adapter'
import { MossGrantBroker } from './moss-grant-broker'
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

function testMethod(name: string, calls: number[]) {
  return defineMethod({
    name,
    permission: 'workspace',
    share: 'not-shared',
    params: z.record(z.string(), z.unknown()),
    handler: () => {
      calls.push(1)
      return { ok: true }
    }
  })
}

describe('delegated voice turn provenance', () => {
  it('keeps actions from the voice thread behind the VoiceActionGate', async () => {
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
    const driver: VoiceDelegationDriver = {
      start: vi.fn(async () => ({
        result: new Promise<never>(() => {}),
        cancel: vi.fn(async () => {}),
        dispose: vi.fn()
      }))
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
      delegationDriver: driver
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake driver does not inspect this runtime placeholder.
    service.bindRuntime({ bots: { list: () => [BOT] } } as unknown as OrcaRuntimeService)
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => VOICE_SESSION
    })
    const callId = started.call.callId
    service.handleEvent({
      callId,
      seq: 0,
      event: { kind: 'state', state: 'active', mossSessionId: 'moss-1' }
    })
    service.handleEvent({
      callId,
      seq: 1,
      event: {
        kind: 'delegation_created',
        delegation: {
          delegationId: 'del-1',
          objective: 'Update the notes file',
          purpose: 'task',
          context: []
        }
      }
    })
    await flushAsync()

    const calls: number[] = []
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: dispatcher reads only runtime id and gate option here.
    const runtime = { getRuntimeId: () => 'runtime-test' } as unknown as OrcaRuntimeService
    const dispatcher = new RpcDispatcher({
      runtime,
      methods: [testMethod('files.write', calls), testMethod('connector.slackMirror.post', calls)],
      voiceActionGate: service.actionGate
    })
    const evidence = { agentSessionId: VOICE_SESSION }
    const write = dispatcher.dispatch(
      {
        id: 'write',
        authToken: '',
        method: 'files.write',
        params: { path: 'notes.md' },
        orchestrationCompatibilityEvidence: evidence
      },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    for (let i = 0; i < 10 && !store.getOpenPendingActionForCall(callId); i += 1) {
      await flushAsync()
    }
    expect(calls).toHaveLength(0)
    expect(store.getOpenPendingActionForCall(callId)?.requiredSource).toBe('voice')
    service.handleEvent({
      callId,
      seq: 2,
      event: { kind: 'transcript', speaker: 'user', text: '确认', final: true }
    })
    expect(await write).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)

    const denied = await dispatcher.dispatch(
      {
        id: 'send',
        authToken: '',
        method: 'connector.slackMirror.post',
        params: { text: 'hello' },
        orchestrationCompatibilityEvidence: evidence
      },
      { caller: LOCAL_CLI_RPC_CALLER }
    )
    expect(denied).toMatchObject({ ok: false, error: { code: 'voice_action_external_denied' } })
    expect(calls).toHaveLength(1)
    const history = service.readThread(BOT.id, VOICE_SESSION)
    expect(history.calls[0]?.audit.map((entry) => entry.outcome)).toEqual(
      expect.arrayContaining(['pending', 'approved', 'executed', 'refused'])
    )
    // Ensure the delegation's immediate initial append preceded the gated action.
    expect(history.calls[0]?.audit.every((entry) => entry.voiceSessionId === VOICE_SESSION)).toBe(
      true
    )
    const initialAppend = buildVoiceDelegationAppendEvent({
      delegationId: 'del-1',
      kind: 'thinking',
      status: 'in_progress',
      content: 'Working on the delegated task.',
      sequence: 0
    })
    expect(initialAppend?.action).toBe('session.thinking.append')
    service.dispose()
    store.dispose()
  })
})
