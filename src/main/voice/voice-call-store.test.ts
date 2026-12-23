import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  VOICE_ACTION_AUDIT_OUTCOMES,
  type VoiceCallRecord,
  type VoicePendingAction
} from '../../shared/realtime-voice/voice-call-types'
import { VoiceCallStore, voiceCallStoreFile } from './voice-call-store'

function makeCall(overrides: Partial<VoiceCallRecord> = {}): VoiceCallRecord {
  const startedAt = overrides.startedAt ?? 1_000
  return {
    callId: `call-${startedAt}`,
    botId: 'bot-1',
    hostId: 'local',
    origin: 'macos-desktop',
    voiceSessionId: 'voice-session-1',
    mossSessionId: null,
    state: 'starting',
    caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
    model: 'moss-live-1.1',
    startedAt,
    updatedAt: startedAt,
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
    id: 'action-1',
    callId: 'call-1',
    botId: 'bot-1',
    voiceSessionId: 'voice-session-1',
    turnId: null,
    kind: 'bot.item.add',
    risk: 'mutate',
    summary: 'Add an item',
    argsDigest: 'sha256:abc',
    requiredSource: 'voice',
    expiresAt: 61_000,
    status: 'pending',
    decisionSource: null,
    decidedAt: null,
    executedAt: null,
    error: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    ...overrides
  }
}

describe('VoiceCallStore', () => {
  const dirs: string[] = []
  const stores: VoiceCallStore[] = []
  const open = (path: string): VoiceCallStore => {
    const store = VoiceCallStore.open(path)
    stores.push(store)
    return store
  }
  afterEach(() => {
    for (const store of stores.splice(0)) {
      store.dispose()
    }
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps one active call per bot and releases it on finish', () => {
    const store = open(':memory:')
    expect(store.createCall(makeCall({ callId: 'call-a' }))?.callId).toBe('call-a')
    expect(store.createCall(makeCall({ callId: 'call-b', startedAt: 2_000 }))).toBeNull()
    expect(store.getActiveCallForBot('bot-1')?.callId).toBe('call-a')
    expect(store.createCall(makeCall({ callId: 'call-other', botId: 'bot-2' }))?.callId).toBe(
      'call-other'
    )

    expect(store.setMossSessionId('call-a', 'moss-sess-1', 2_000)).toBe(true)
    expect(store.updateCallState('call-a', 'active', 2_500)).toBe(true)
    expect(store.updateCallProgress('call-a', { durationMs: 60_000, estimatedCostCny: 0.5 })).toBe(
      true
    )
    expect(() => store.updateCallState('call-a', 'ended')).toThrow('Use finishCall')
    expect(store.getCall('call-a')).toMatchObject({
      state: 'active',
      mossSessionId: 'moss-sess-1',
      durationMs: 60_000,
      estimatedCostCny: 0.5
    })

    const ended = store.finishCall('call-a', {
      endReason: 'user_hangup',
      endedAt: 3_000,
      durationMs: 2_000,
      estimatedCostCny: 0.02
    })
    expect(ended).toMatchObject({
      state: 'ended',
      endedAt: 3_000,
      endReason: 'user_hangup'
    })
    expect(
      store.finishCall('call-a', {
        endReason: 'user_hangup',
        endedAt: 3_000,
        durationMs: 2_000,
        estimatedCostCny: 0.02
      })
    ).toBeNull()
    expect(store.getActiveCallForBot('bot-1')).toBeNull()
    expect(store.createCall(makeCall({ callId: 'call-c', startedAt: 4_000 }))?.callId).toBe(
      'call-c'
    )
    expect(store.listCallsForBot('bot-1').map((call) => call.callId)).toEqual(['call-c', 'call-a'])
  })

  it('rejects ending via updateCallState so active locks cannot leak', () => {
    const store = open(':memory:')
    store.createCall(makeCall({ callId: 'call-a' }))
    expect(() => store.updateCallState('call-a', 'ended')).toThrow('Use finishCall')
    expect(store.updateCallState('call-a', 'active', 1_500)).toBe(true)
  })

  it('recovers orphaned active calls with elapsed duration and estimated cost', () => {
    const store = open(':memory:')
    store.createCall(makeCall({ callId: 'call-old', startedAt: 0 }))
    store.createCall(makeCall({ callId: 'call-other', botId: 'bot-2', startedAt: 0 }))
    const recovered = store.recoverOrphanedCalls(60_000)
    expect(recovered).toHaveLength(2)
    expect(recovered[0]).toMatchObject({
      state: 'ended',
      endReason: 'orphan_recovered',
      endedAt: 60_000,
      durationMs: 60_000,
      estimatedCostCny: 0.5
    })
    expect(store.listActiveCalls()).toEqual([])
    expect(store.createCall(makeCall({ callId: 'call-new', startedAt: 70_000 }))).not.toBeNull()
  })

  it('persists calls and transcript events across reopen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'voice-call-store-'))
    dirs.push(dir)
    const path = voiceCallStoreFile(dir)
    const store = open(path)
    store.createCall(makeCall({ callId: 'call-a' }))
    expect(
      store.appendTranscriptEvent({
        callId: 'call-a',
        seq: 0,
        at: 1_000,
        speaker: 'user',
        text: 'hello',
        final: false
      })
    ).toBe(true)
    expect(
      store.appendTranscriptEvent({
        callId: 'call-a',
        seq: 0,
        at: 1_001,
        speaker: 'user',
        text: 'duplicate',
        final: true
      })
    ).toBe(false)
    expect(
      store.appendTranscriptEvent({
        callId: 'call-a',
        seq: 1,
        at: 1_100,
        speaker: 'assistant',
        text: 'hi',
        final: true,
        delegationId: 'del-1',
        itemId: 'item-1'
      })
    ).toBe(true)
    store.dispose()
    stores.splice(stores.indexOf(store), 1)
    const reopened = open(path)
    expect(reopened.getCall('call-a')?.callId).toBe('call-a')
    expect(reopened.listTranscriptEvents('call-a')).toEqual([
      { callId: 'call-a', seq: 0, at: 1_000, speaker: 'user', text: 'hello', final: false },
      {
        callId: 'call-a',
        seq: 1,
        at: 1_100,
        speaker: 'assistant',
        text: 'hi',
        final: true,
        delegationId: 'del-1',
        itemId: 'item-1'
      }
    ])
    expect(
      reopened.listTranscriptEvents('call-a', { afterSeq: 0 }).map((event) => event.seq)
    ).toEqual([1])
  })

  it('manages pending-action TTL, decisions, execution and audit', () => {
    const store = open(':memory:')
    store.createCall(makeCall({ callId: 'call-1' }))
    const action = makePendingAction({ expiresAt: 61_000 })
    expect(store.createPendingAction(action)?.status).toBe('pending')
    expect(store.createPendingAction(action)).toBeNull()
    expect(store.getPendingAction('action-1')?.argsDigest).toBe('sha256:abc')
    expect(
      store.decidePendingAction('action-1', {
        status: 'approved',
        source: 'voice',
        decidedAt: 61_000
      })
    ).toBeNull()
    expect(
      store.decidePendingAction('action-1', {
        status: 'approved',
        source: 'voice',
        decidedAt: 30_000
      })
    ).toMatchObject({ status: 'approved', decisionSource: 'voice', decidedAt: 30_000 })
    expect(store.completePendingAction('action-1', 'executed', 31_000)).toMatchObject({
      status: 'executed',
      executedAt: 31_000
    })
    expect(store.completePendingAction('action-1', 'failed', 32_000)).toBeNull()

    const second = makePendingAction({ id: 'action-2', expiresAt: 70_000 })
    store.createPendingAction(second)
    expect(
      store.decidePendingAction('action-2', {
        status: 'denied',
        source: 'ui',
        decidedAt: 62_000
      })?.status
    ).toBe('denied')

    store.createPendingAction(makePendingAction({ id: 'action-3', expiresAt: 70_000 }))
    expect(store.expirePendingActions(70_000)).toBe(1)
    expect(store.getPendingAction('action-3')?.status).toBe('expired')
    expect(
      store.decidePendingAction('action-3', {
        status: 'approved',
        source: 'voice',
        decidedAt: 70_001
      })
    ).toBeNull()

    const audit = store.appendActionAudit({
      callId: 'call-1',
      botId: 'bot-1',
      voiceSessionId: 'voice-session-1',
      turnId: null,
      pendingActionId: 'action-1',
      kind: 'bot.item.add',
      risk: 'mutate',
      argsDigest: 'sha256:abc',
      summary: 'Add an item',
      outcome: VOICE_ACTION_AUDIT_OUTCOMES[6],
      source: 'voice',
      error: null,
      at: 31_000
    })
    expect(audit).toMatchObject({ id: 1, outcome: 'executed', pendingActionId: 'action-1' })
    expect(store.listActionAudit('call-1')).toHaveLength(1)
    expect(store.listPendingActions('call-1').map((entry) => entry.id)).toEqual([
      'action-1',
      'action-2',
      'action-3'
    ])
  })

  it('deletes one call or every call of a deleted bot with its child rows', () => {
    const store = open(':memory:')
    store.createCall(makeCall({ callId: 'call-1' }))
    store.createCall(makeCall({ callId: 'call-2', botId: 'bot-2' }))
    store.appendTranscriptEvent({
      callId: 'call-1',
      seq: 0,
      at: 1_000,
      speaker: 'user',
      text: 'hello',
      final: true
    })
    store.createPendingAction(makePendingAction({ id: 'action-1' }))
    store.createPendingAction(
      makePendingAction({ id: 'action-2', callId: 'call-2', botId: 'bot-2' })
    )
    store.appendActionAudit({
      callId: 'call-1',
      botId: 'bot-1',
      voiceSessionId: 'voice-session-1',
      turnId: null,
      pendingActionId: 'action-1',
      kind: 'bot.item.add',
      risk: 'mutate',
      argsDigest: 'sha256:abc',
      summary: 'Add an item',
      outcome: 'allowed',
      source: null,
      error: null,
      at: 1_000
    })

    expect(store.deleteCallsForBot('bot-1')).toBe(1)
    expect(store.getCall('call-1')).toBeNull()
    expect(store.listTranscriptEvents('call-1')).toEqual([])
    expect(store.listPendingActions('call-1')).toEqual([])
    expect(store.listActionAudit('call-1')).toEqual([])
    expect(store.getCall('call-2')).not.toBeNull()
    expect(store.getPendingAction('action-2')).not.toBeNull()
    expect(store.deleteCall('call-2')).toBe(true)
    expect(store.deleteCall('call-2')).toBe(false)
    expect(store.getPendingAction('action-2')).toBeNull()
  })
})
