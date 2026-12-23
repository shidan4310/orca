import { describe, expect, it } from 'vitest'
import { VoiceCallError } from './voice-call-error'
import { parseVoiceTranscriptDecision, voiceActionDigest } from './voice-action-digest'
import { classifyVoiceAction } from './voice-action-policy'
import { VoiceCallStore } from './voice-call-store'
import { FakeMossRealtimeAdapter } from './fake-moss-realtime-adapter'
import { MossGrantBroker } from './moss-grant-broker'
import { VoiceCallService } from './voice-call-service'

const SETTINGS = {
  enabled: true,
  model: 'moss-live-1.1',
  defaultMaxDurationMinutes: 15,
  defaultMaxCostCny: 5,
  cnyPerMinute: 0.5
}
const BOT = { id: 'bot-1', hostId: 'local' as const, name: 'Atlas', paused: false }

describe('voice action policy', () => {
  it('classifies reads, direct work, voice confirmations, destructive UI actions, and external denies', () => {
    expect(classifyVoiceAction('voice.call.subscribe', {})).toMatchObject({
      category: 'read',
      risk: 'read'
    })
    expect(classifyVoiceAction('worktree.list', {})).toMatchObject({
      category: 'read',
      risk: 'read'
    })
    expect(classifyVoiceAction('connector.act', { verb: 'find' })).toMatchObject({
      category: 'read'
    })
    expect(classifyVoiceAction('orchestration.workerStart', {})).toMatchObject({
      category: 'direct',
      risk: 'mutate'
    })
    expect(classifyVoiceAction('worktree.create', {})).toMatchObject({ category: 'direct' })
    expect(classifyVoiceAction('bots.items.add', {})).toMatchObject({ category: 'direct' })
    expect(classifyVoiceAction('bots.items.comment', {})).toMatchObject({ category: 'direct' })
    expect(classifyVoiceAction('bots.items.set', { title: 'New title' })).toMatchObject({
      category: 'direct'
    })
    expect(classifyVoiceAction('bots.items.set', { status: 'done' })).toMatchObject({
      category: 'confirm',
      requiredSource: 'voice'
    })
    expect(classifyVoiceAction('bots.items.set', { status: 'done', force: true })).toMatchObject({
      category: 'destructive',
      requiredSource: 'ui'
    })
    expect(classifyVoiceAction('orchestration.workerStop', {})).toMatchObject({
      category: 'confirm',
      requiredSource: 'voice'
    })
    expect(classifyVoiceAction('bots.items.done', {})).toMatchObject({ category: 'confirm' })
    expect(classifyVoiceAction('bots.items.cancel', { force: true })).toMatchObject({
      category: 'destructive',
      requiredSource: 'ui'
    })
    expect(classifyVoiceAction('github.mergePR', {})).toMatchObject({
      category: 'confirm',
      requiredSource: 'voice'
    })
    expect(classifyVoiceAction('files.delete', {})).toMatchObject({
      category: 'destructive',
      requiredSource: 'ui'
    })
    expect(classifyVoiceAction('worktree.rm', {})).toMatchObject({ category: 'destructive' })
    expect(classifyVoiceAction('orchestration.workerAbandon', {})).toMatchObject({
      category: 'destructive'
    })
    expect(classifyVoiceAction('connector.act', { verb: 'post' })).toMatchObject({
      category: 'deny_external'
    })
    expect(classifyVoiceAction('connector.reply', {})).toMatchObject({ category: 'deny_external' })
    expect(classifyVoiceAction('github.addIssueComment', {})).toMatchObject({
      category: 'deny_external'
    })
    expect(classifyVoiceAction('linear.issueAddComment', {})).toMatchObject({
      category: 'deny_external'
    })
  })

  it('accepts only explicit transcript confirmations and cancellations', () => {
    for (const text of ['确认', ' 确认！ ', '确认执行', '确定', 'confirm', 'CONFIRMED']) {
      expect(parseVoiceTranscriptDecision(text), text).toBe('confirm')
    }
    for (const text of ['取消', '取消操作', '取消确认', 'Cancel!']) {
      expect(parseVoiceTranscriptDecision(text), text).toBe('cancel')
    }
    for (const text of [
      '不确认',
      '嗯',
      '好',
      '好的',
      '可以',
      '行',
      '对',
      '好的确认吧',
      '取消什么？不',
      ''
    ]) {
      expect(parseVoiceTranscriptDecision(text), text).toBeNull()
    }
  })

  it('digests normalized args without exposing values', () => {
    const a = voiceActionDigest({ b: 1, a: { text: 'secret' } })
    const b = voiceActionDigest({ a: { text: 'secret' }, b: 1 })
    expect(a).toBe(b)
    expect(a).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(a).not.toContain('secret')
  })
})

describe('voice action startup recovery', () => {
  it('expires open pending actions and audits the restart', async () => {
    const store = VoiceCallStore.open(':memory:')
    const broker = new MossGrantBroker({
      port: new FakeMossRealtimeAdapter(),
      resolveApiKey: async () => ({ apiKey: 'unit-key', source: 'saved' as const })
    })
    const service = new VoiceCallService({
      store,
      broker,
      now: () => 1_000,
      platform: 'darwin',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake timeout handles are never passed to Node's timers.
      setTimer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {}
    })
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => 'voice-session-1'
    })
    store.createPendingAction({
      id: 'action-1',
      callId: started.call.callId,
      botId: BOT.id,
      voiceSessionId: 'voice-session-1',
      turnId: null,
      kind: 'files.write',
      risk: 'mutate',
      summary: 'Write file',
      argsDigest: 'sha256:abc',
      requiredSource: 'voice',
      expiresAt: 61_000,
      status: 'pending',
      decisionSource: null,
      decidedAt: null,
      executedAt: null,
      error: null,
      createdAt: 1_000,
      updatedAt: 1_000
    })
    service.recoverOrphanedCalls()
    expect(store.getPendingAction('action-1')).toMatchObject({ status: 'expired' })
    expect(store.listActionAudit(started.call.callId)).toContainEqual(
      expect.objectContaining({
        pendingActionId: 'action-1',
        outcome: 'expired',
        error: 'backend_restart'
      })
    )
    expect(() => service.actionGate.decideFromUi('missing', 'approved')).toThrow(VoiceCallError)
    service.dispose()
    store.dispose()
  })
})

describe('voice action call-end defense', () => {
  it('does not approve a pending action after its call row was ended directly', async () => {
    const store = VoiceCallStore.open(':memory:')
    const broker = new MossGrantBroker({
      port: new FakeMossRealtimeAdapter(),
      resolveApiKey: async () => ({ apiKey: 'unit-key', source: 'saved' as const })
    })
    const service = new VoiceCallService({
      store,
      broker,
      now: () => 2_000,
      platform: 'darwin',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake timeout handles are never passed to Node timers.
      setTimer: () => 1 as unknown as ReturnType<typeof setTimeout>,
      clearTimer: () => {}
    })
    const started = await service.startCall({
      bot: BOT,
      settings: SETTINGS,
      createVoiceSession: async () => 'voice-session-2'
    })
    store.createPendingAction({
      id: 'action-direct',
      callId: started.call.callId,
      botId: BOT.id,
      voiceSessionId: 'voice-session-2',
      turnId: null,
      kind: 'files.delete',
      risk: 'destructive',
      summary: 'Delete file',
      argsDigest: 'sha256:abc',
      requiredSource: 'ui',
      expiresAt: 62_000,
      status: 'pending',
      decisionSource: null,
      decidedAt: null,
      executedAt: null,
      error: null,
      createdAt: 2_000,
      updatedAt: 2_000
    })
    store.finishCall(started.call.callId, {
      endReason: 'user_hangup',
      endedAt: 2_500,
      durationMs: 500,
      estimatedCostCny: 0
    })
    let code: string | null = null
    try {
      service.actionGate.decideFromUi('action-direct', 'approved')
    } catch (error) {
      code = error instanceof VoiceCallError ? error.code : null
    }
    expect(code).toBe('voice_action_expired')
    expect(store.getPendingAction('action-direct')?.status).toBe('expired')
    expect(store.listActionAudit(started.call.callId)).toContainEqual(
      expect.objectContaining({ outcome: 'expired', pendingActionId: 'action-direct' })
    )
    service.dispose()
    store.dispose()
  })
})
