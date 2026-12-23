import type SyncDatabase from '../sqlite/sync-database'
import type {
  VoiceActionAuditEntry,
  VoiceCallRecord,
  VoicePendingAction,
  VoicePendingActionDecisionSource,
  VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import { auditOfRow, callOfRow, pendingActionOfRow, transcriptOfRow } from './voice-call-store-rows'

export function appendTranscriptEvent(db: SyncDatabase, event: VoiceTranscriptEvent): boolean {
  return (
    db
      .prepare(
        `INSERT INTO voice_transcript_events (call_id, seq, at, speaker, text, final, delegation_id, item_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING`
      )
      .run(
        event.callId,
        event.seq,
        event.at,
        event.speaker,
        event.text,
        event.final ? 1 : 0,
        event.delegationId ?? null,
        event.itemId ?? null
      ).changes > 0
  )
}

export function listTranscriptEvents(
  db: SyncDatabase,
  callId: string,
  options: { afterSeq?: number; limit?: number } = {}
): VoiceTranscriptEvent[] {
  const afterSeq = options.afterSeq ?? -1
  const limit = options.limit ?? 10_000
  return db
    .prepare(
      `SELECT * FROM voice_transcript_events
        WHERE call_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?`
    )
    .all(callId, afterSeq, Math.max(1, Math.floor(limit)))
    .flatMap((row) => transcriptOfRow(row) ?? [])
}

export function createPendingAction(
  db: SyncDatabase,
  action: VoicePendingAction
): VoicePendingAction | null {
  const rows = db
    .prepare(
      `INSERT INTO voice_pending_actions (id, call_id, bot_id, voice_session_id, turn_id, kind, risk,
         summary, args_digest, expires_at, status, decision_source, decided_at, executed_at, error,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING RETURNING *`
    )
    .all(
      action.id,
      action.callId,
      action.botId,
      action.voiceSessionId,
      action.turnId,
      action.kind,
      action.risk,
      action.summary,
      action.argsDigest,
      action.expiresAt,
      action.status,
      action.decisionSource,
      action.decidedAt,
      action.executedAt,
      action.error,
      action.createdAt,
      action.updatedAt
    )
  return rows[0] ? pendingActionOfRow(rows[0]) : null
}

export function getPendingAction(db: SyncDatabase, id: string): VoicePendingAction | null {
  const row = db.prepare(`SELECT * FROM voice_pending_actions WHERE id = ?`).get(id)
  return row ? pendingActionOfRow(row) : null
}

export function listPendingActions(db: SyncDatabase, callId: string): VoicePendingAction[] {
  return db
    .prepare(
      `SELECT * FROM voice_pending_actions
        WHERE call_id = ? ORDER BY created_at ASC`
    )
    .all(callId)
    .flatMap((row) => pendingActionOfRow(row) ?? [])
}

export function decidePendingAction(
  db: SyncDatabase,
  id: string,
  decision: {
    status: 'approved' | 'denied'
    source: VoicePendingActionDecisionSource
    decidedAt: number
  }
): VoicePendingAction | null {
  const row = db
    .prepare(
      `UPDATE voice_pending_actions
          SET status = ?, decision_source = ?, decided_at = ?, updated_at = ?
        WHERE id = ? AND status = 'pending' AND expires_at > ?
        RETURNING *`
    )
    .get(
      decision.status,
      decision.source,
      decision.decidedAt,
      decision.decidedAt,
      id,
      decision.decidedAt
    )
  return row ? pendingActionOfRow(row) : null
}

export function expirePendingActions(db: SyncDatabase, now = Date.now(), callId?: string): number {
  const run = callId
    ? db
        .prepare(
          `UPDATE voice_pending_actions SET status = 'expired', updated_at = ?
            WHERE call_id = ? AND status = 'pending' AND expires_at <= ?`
        )
        .run(now, callId, now)
    : db
        .prepare(
          `UPDATE voice_pending_actions SET status = 'expired', updated_at = ?
            WHERE status = 'pending' AND expires_at <= ?`
        )
        .run(now, now)
  return Number(run.changes)
}

export function completePendingAction(
  db: SyncDatabase,
  id: string,
  status: 'executed' | 'failed',
  completedAt: number,
  error: string | null = null
): VoicePendingAction | null {
  const row = db
    .prepare(
      `UPDATE voice_pending_actions
          SET status = ?, executed_at = ?, error = ?, updated_at = ?
        WHERE id = ? AND status = 'approved'
        RETURNING *`
    )
    .get(status, completedAt, error, completedAt, id)
  return row ? pendingActionOfRow(row) : null
}

export function appendActionAudit(
  db: SyncDatabase,
  entry: Omit<VoiceActionAuditEntry, 'id'>
): VoiceActionAuditEntry {
  const rows = db
    .prepare(
      `INSERT INTO voice_action_audit
        (call_id, bot_id, voice_session_id, turn_id, pending_action_id, kind, risk, args_digest,
         summary, outcome, source, error, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`
    )
    .all(
      entry.callId,
      entry.botId,
      entry.voiceSessionId,
      entry.turnId,
      entry.pendingActionId,
      entry.kind,
      entry.risk,
      entry.argsDigest,
      entry.summary,
      entry.outcome,
      entry.source,
      entry.error,
      entry.at
    )
  const audit = rows[0] ? auditOfRow(rows[0]) : null
  if (!audit) {
    throw new Error('Failed to append voice action audit')
  }
  return audit
}

export function listActionAudit(db: SyncDatabase, callId: string): VoiceActionAuditEntry[] {
  return db
    .prepare(`SELECT * FROM voice_action_audit WHERE call_id = ? ORDER BY id ASC`)
    .all(callId)
    .flatMap((row) => auditOfRow(row) ?? [])
}

/** Removes one call and its transcript, pending actions and audit rows. */
export function deleteCall(db: SyncDatabase, callId: string): boolean {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('DELETE FROM voice_transcript_events WHERE call_id = ?').run(callId)
    db.prepare('DELETE FROM voice_pending_actions WHERE call_id = ?').run(callId)
    db.prepare('DELETE FROM voice_action_audit WHERE call_id = ?').run(callId)
    const deleted = db.prepare('DELETE FROM voice_calls WHERE call_id = ?').run(callId).changes > 0
    db.exec('COMMIT')
    return deleted
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}

/** Removes all voice records for a deleted bot. */
export function deleteCallsForBot(db: SyncDatabase, botId: string): number {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'DELETE FROM voice_transcript_events WHERE call_id IN (SELECT call_id FROM voice_calls WHERE bot_id = ?)'
    ).run(botId)
    db.prepare(
      'DELETE FROM voice_pending_actions WHERE call_id IN (SELECT call_id FROM voice_calls WHERE bot_id = ?)'
    ).run(botId)
    db.prepare(
      'DELETE FROM voice_action_audit WHERE call_id IN (SELECT call_id FROM voice_calls WHERE bot_id = ?)'
    ).run(botId)
    const deleted = Number(
      db.prepare('DELETE FROM voice_calls WHERE bot_id = ?').run(botId).changes
    )
    db.exec('COMMIT')
    return deleted
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}

export function getActiveCallForVoiceSession(
  db: SyncDatabase,
  voiceSessionId: string
): VoiceCallRecord | null {
  const row = db
    .prepare('SELECT * FROM voice_calls WHERE voice_session_id = ? AND ended_at IS NULL LIMIT 1')
    .get(voiceSessionId)
  return row ? callOfRow(row) : null
}

export function listCallsForVoiceSession(
  db: SyncDatabase,
  voiceSessionId: string
): VoiceCallRecord[] {
  return db
    .prepare('SELECT * FROM voice_calls WHERE voice_session_id = ? ORDER BY started_at ASC')
    .all(voiceSessionId)
    .flatMap((row) => callOfRow(row) ?? [])
}

export function updateVoiceSessionId(
  db: SyncDatabase,
  callId: string,
  voiceSessionId: string,
  updatedAt: number
): boolean {
  return (
    db
      .prepare(
        'UPDATE voice_calls SET voice_session_id = ?, updated_at = ? WHERE call_id = ? AND ended_at IS NULL'
      )
      .run(voiceSessionId, updatedAt, callId).changes > 0
  )
}

export function deleteCallsForVoiceSession(db: SyncDatabase, voiceSessionId: string): number {
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'DELETE FROM voice_transcript_events WHERE call_id IN (SELECT call_id FROM voice_calls WHERE voice_session_id = ?)'
    ).run(voiceSessionId)
    db.prepare(
      'DELETE FROM voice_pending_actions WHERE call_id IN (SELECT call_id FROM voice_calls WHERE voice_session_id = ?)'
    ).run(voiceSessionId)
    db.prepare(
      'DELETE FROM voice_action_audit WHERE call_id IN (SELECT call_id FROM voice_calls WHERE voice_session_id = ?)'
    ).run(voiceSessionId)
    const deleted = Number(
      db.prepare('DELETE FROM voice_calls WHERE voice_session_id = ?').run(voiceSessionId).changes
    )
    db.exec('COMMIT')
    return deleted
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}
