import { describe, expect, it } from 'vitest'
import type {
  VoiceCallRecord,
  VoicePendingAction,
  VoiceThreadHistory
} from '../../shared/realtime-voice/voice-call-types'
import { FakeMossRealtimeAdapter } from './fake-moss-realtime-adapter'
import { MossGrantBroker } from './moss-grant-broker'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore } from './voice-call-store'
import { VoiceCallError } from './voice-call-error'

const BOT = { id: 'bot-1', hostId: 'local' as const, name: 'Atlas', paused: false }
const SETTINGS = {
  enabled: true,
  model: 'moss-live-1.1',
  defaultMaxDurationMinutes: 15,
  defaultMaxCostCny: 5,
  cnyPerMinute: 0.5
}

function setup() {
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
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake scheduler handle is never passed to a real timer.
    setTimer: () => 1 as unknown as ReturnType<typeof setTimeout>,
    clearTimer: () => {}
  })
  return { store, service }
}

function pending(call: VoiceCallRecord): VoicePendingAction {
  return {
    id: 'action-1',
    callId: call.callId,
    botId: call.botId,
    voiceSessionId: call.voiceSessionId,
    turnId: null,
    kind: 'bots.items.add',
    risk: 'mutate',
    summary: 'Add item',
    argsDigest: 'sha256:x',
    requiredSource: 'voice',
    expiresAt: 61_000,
    status: 'pending',
    decisionSource: null,
    decidedAt: null,
    executedAt: null,
    error: null,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

describe('voice thread lifecycle', () => {
  it('creates and persists an independent voice session, and rolls back when creation fails', async () => {
    const { store, service } = setup()
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => 'voice-session-1'
    })
    expect(started.call.voiceSessionId).toBe('voice-session-1')
    expect(store.getCall(started.call.callId)?.voiceSessionId).toBe('voice-session-1')
    service.dispose()
    store.dispose()

    const failed = setup()
    let called = false
    await expect(
      failed.service.startCall({
        bot: BOT,
        settings: SETTINGS,
        createVoiceSession: async () => {
          called = true
          throw new Error('thread failed')
        }
      })
    ).rejects.toMatchObject({ code: 'voice_session_failed' })
    expect(called).toBe(true)
    expect(failed.store.listActiveCalls()).toEqual([])
    expect(failed.store.listCallsForBot('bot-1')[0]).toMatchObject({
      state: 'ended',
      endReason: 'provider_error',
      lastErrorCode: 'voice_session_failed'
    })
    failed.service.dispose()
    failed.store.dispose()
  })

  it('reads ordered thread history and rejects unknown or wrong-bot threads', async () => {
    const { store, service } = setup()
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => 'voice-session-1'
    })
    const callId = started.call.callId
    service.handleEvent({
      callId,
      seq: 2,
      at: 2_200,
      event: { kind: 'transcript', speaker: 'assistant', text: 'world', final: true }
    })
    service.handleEvent({
      callId,
      seq: 1,
      at: 2_100,
      event: { kind: 'transcript', speaker: 'user', text: 'hello', final: true }
    })
    store.createPendingAction(pending(started.call))
    store.appendActionAudit({
      callId,
      botId: 'bot-1',
      voiceSessionId: 'voice-session-1',
      turnId: null,
      pendingActionId: 'action-1',
      kind: 'bots.items.add',
      risk: 'mutate',
      argsDigest: 'sha256:x',
      summary: 'Add item',
      outcome: 'allowed',
      source: null,
      error: null,
      at: 2_300
    })
    const history: VoiceThreadHistory = service.readThread('bot-1', 'voice-session-1')
    expect(history.calls).toHaveLength(1)
    expect(history.calls[0].call.callId).toBe(callId)
    expect(history.calls[0].transcript.map((event) => [event.seq, event.text])).toEqual([
      [1, 'hello'],
      [2, 'world']
    ])
    expect(history.calls[0].pendingActions).toHaveLength(1)
    expect(history.calls[0].audit).toHaveLength(1)
    expect(() => service.readThread('bot-1', 'missing')).toThrow(VoiceCallError)
    expect(() => service.readThread('bot-2', 'voice-session-1')).toThrow(VoiceCallError)
    service.dispose()
    store.dispose()
  })

  it('ends an active call and deletes its transcripts, pending actions and audit once', async () => {
    const { store, service } = setup()
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => 'voice-session-1'
    })
    service.handleEvent({
      callId: started.call.callId,
      seq: 1,
      at: 1_100,
      event: { kind: 'transcript', speaker: 'user', text: 'hello', final: true }
    })
    store.createPendingAction(pending(started.call))
    store.appendActionAudit({
      callId: started.call.callId,
      botId: 'bot-1',
      voiceSessionId: 'voice-session-1',
      turnId: null,
      pendingActionId: 'action-1',
      kind: 'bots.items.add',
      risk: 'mutate',
      argsDigest: 'sha256:x',
      summary: 'Add item',
      outcome: 'pending',
      source: null,
      error: null,
      at: 1_200
    })
    const ended: string[] = []
    service.subscribe(started.call.callId, (event) => {
      if (event.type === 'end_requested') {
        ended.push(event.reason)
      }
    })
    expect(await service.deleteVoiceThread('voice-session-1')).toBe(1)
    expect(ended).toEqual(['user_hangup'])
    expect(store.getCall(started.call.callId)).toBeNull()
    expect(store.listTranscriptEvents(started.call.callId)).toEqual([])
    expect(store.listPendingActions(started.call.callId)).toEqual([])
    expect(store.listActionAudit(started.call.callId)).toEqual([])
    expect(store.getActiveCallForBot('bot-1')).toBeNull()
    expect(await service.deleteVoiceThread('voice-session-1')).toBe(0)
    service.dispose()
    store.dispose()
  })
})
