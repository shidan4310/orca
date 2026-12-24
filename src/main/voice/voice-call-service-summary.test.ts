import { afterEach, describe, expect, it } from 'vitest'
import type { VoiceCallRecord } from '../../shared/realtime-voice/voice-call-types'
import {
  summarizeVoiceCall,
  VOICE_CALL_SUMMARY_OBJECTIVE_MAX_CHARS,
  VOICE_CALL_SUMMARY_TEXT_MAX_CHARS
} from '../../shared/realtime-voice/voice-call-summary'
import { listVoiceCallSummaries } from './voice-call-service-summary'
import { VoiceCallStore } from './voice-call-store'

function call(overrides: Partial<VoiceCallRecord> = {}): VoiceCallRecord {
  return {
    callId: 'call-1',
    botId: 'bot-1',
    hostId: 'local',
    origin: 'macos-desktop',
    voiceSessionId: 'voice-session-1',
    mossSessionId: 'moss-1',
    state: 'active',
    caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.25 },
    model: 'moss-live-1.1',
    startedAt: 1_000,
    updatedAt: 1_000,
    endedAt: null,
    durationMs: 0,
    estimatedCostCny: 0,
    endReason: null,
    lastErrorCode: null,
    ...overrides
  }
}

const stores: VoiceCallStore[] = []
function makeStore(): VoiceCallStore {
  const store = VoiceCallStore.open(':memory:')
  stores.push(store)
  return store
}

afterEach(() => {
  for (const store of stores.splice(0)) {
    store.dispose()
  }
})

describe('voice call summaries', () => {
  it('returns newest-first bounded summaries for one bot, skipping placeholder sessions', () => {
    const store = makeStore()
    store.createCall(
      call({
        callId: 'old',
        voiceSessionId: 'vs-old',
        state: 'ended',
        startedAt: 100,
        updatedAt: 150,
        endedAt: 150,
        durationMs: 50,
        endReason: 'user_hangup'
      })
    )
    store.createCall(
      call({
        callId: 'mid',
        voiceSessionId: 'vs-mid',
        state: 'ended',
        startedAt: 200,
        updatedAt: 250,
        endedAt: 250,
        durationMs: 50,
        endReason: 'user_hangup'
      })
    )
    store.createCall(
      call({ callId: 'new', voiceSessionId: 'vs-new', startedAt: 300, updatedAt: 300 })
    )
    store.createCall(
      call({
        callId: 'placeholder',
        voiceSessionId: 'voice-call:placeholder',
        state: 'ended',
        startedAt: 400,
        updatedAt: 450,
        endedAt: 450,
        durationMs: 50,
        endReason: 'provider_error'
      })
    )
    store.createCall(
      call({ callId: 'other-bot', botId: 'bot-2', voiceSessionId: 'vs-other', startedAt: 500 })
    )

    const result = listVoiceCallSummaries(store, 'bot-1', 2, 10_300)
    expect(result).toEqual({
      botId: 'bot-1',
      calls: [
        expect.objectContaining({
          callId: 'new',
          voiceSessionId: 'vs-new',
          startedAt: 300,
          endedAt: null,
          durationMs: 10_000,
          state: 'active'
        }),
        expect.objectContaining({ callId: 'mid', voiceSessionId: 'vs-mid' })
      ]
    })
    expect(listVoiceCallSummaries(store, 'bot-1').calls.map((entry) => entry.callId)).toEqual([
      'new',
      'mid',
      'old'
    ])
    expect(listVoiceCallSummaries(store, 'bot-1', 100).calls).toHaveLength(3)
    expect(listVoiceCallSummaries(store, 'missing').calls).toEqual([])
  })

  it('extracts the latest delegation objective, status, update, and clamped excerpt', () => {
    const store = makeStore()
    store.createCall(
      call({
        callId: 'delegated',
        voiceSessionId: 'vs-delegated',
        state: 'ended',
        endedAt: 5_000,
        durationMs: 4_000,
        endReason: 'user_hangup'
      })
    )
    const longObjective = `Create ${'a very long task description '.repeat(20)}`
    const longResult = `Result ${'with details '.repeat(40)}`
    store.appendTranscriptEvent({
      callId: 'delegated',
      seq: 0,
      at: 1_000,
      speaker: 'user',
      text: 'Please delegate this',
      final: true
    })
    store.appendDelegationTranscript({
      callId: 'delegated',
      delegationId: 'del-1',
      text: `Delegation started: ${longObjective}`,
      at: 1_200
    })
    store.appendDelegationTranscript({
      callId: 'delegated',
      delegationId: 'del-1',
      text: 'Delegation progress: Using tool: bash',
      at: 1_300
    })
    store.appendTranscriptEvent({
      callId: 'delegated',
      seq: 1,
      at: 1_400,
      speaker: 'assistant',
      text: `Assistant final ${'excerpt '.repeat(60)}`,
      final: true
    })
    store.appendDelegationTranscript({
      callId: 'delegated',
      delegationId: 'del-1',
      text: `Delegation completed: ${longResult}`,
      at: 2_000
    })
    store.appendTranscriptEvent({
      callId: 'delegated',
      seq: 2,
      at: 2_100,
      speaker: 'user',
      text: 'Thanks',
      final: true
    })

    const summary = listVoiceCallSummaries(store, 'bot-1', 5, 9_000).calls[0]!
    expect(summary).toMatchObject({
      callId: 'delegated',
      endedAt: 5_000,
      durationMs: 4_000,
      endReason: 'user_hangup',
      latestTranscript: 'Thanks',
      delegation: {
        delegationId: 'del-1',
        status: 'completed',
        updatedAt: 2_000
      }
    })
    expect(summary.delegation?.objective).toMatch(/^Create a very long task/)
    expect(Array.from(summary.delegation?.objective ?? '').length).toBeLessThanOrEqual(
      VOICE_CALL_SUMMARY_OBJECTIVE_MAX_CHARS
    )
    expect(summary.delegation?.latestUpdate).toMatch(/^Result with details/)
    expect(Array.from(summary.delegation?.latestUpdate ?? '').length).toBeLessThanOrEqual(
      VOICE_CALL_SUMMARY_TEXT_MAX_CHARS
    )
    expect(JSON.stringify(summary)).not.toContain('test-key')
  })

  it('keeps the latest delegation when several ran and mirrors failed/cancelled status', () => {
    const store = makeStore()
    store.createCall(call({ callId: 'multi', voiceSessionId: 'vs-multi' }))
    store.appendDelegationTranscript({
      callId: 'multi',
      delegationId: 'del-1',
      text: 'Delegation started: First task',
      at: 1_000
    })
    store.appendDelegationTranscript({
      callId: 'multi',
      delegationId: 'del-1',
      text: 'Delegation completed: First result',
      at: 1_100
    })
    store.appendDelegationTranscript({
      callId: 'multi',
      delegationId: 'del-2',
      text: 'Delegation started: Second task',
      at: 1_200
    })
    store.appendDelegationTranscript({
      callId: 'multi',
      delegationId: 'del-2',
      text: 'Delegation failed: Could not finish',
      at: 1_300
    })
    store.appendDelegationTranscript({
      callId: 'multi',
      delegationId: 'del-3',
      text: 'Delegation started: Third task',
      at: 1_400
    })
    store.appendDelegationTranscript({
      callId: 'multi',
      delegationId: 'del-3',
      text: 'Delegation cancelled: call_ended',
      at: 1_500
    })

    const summary = summarizeVoiceCall(
      call({ callId: 'multi', state: 'ended', endedAt: 2_000, durationMs: 1_000 }),
      store.listTranscriptEvents('multi'),
      5_000
    )
    expect(summary.delegation).toMatchObject({
      delegationId: 'del-3',
      objective: 'Third task',
      status: 'cancelled',
      latestUpdate: 'call_ended'
    })
  })
})
