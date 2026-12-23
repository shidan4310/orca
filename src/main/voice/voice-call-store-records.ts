import type SyncDatabase from '../sqlite/sync-database'
import type {
  VoiceActionAuditEntry,
  VoiceCallRecord,
  VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import { auditOfRow, callOfRow, transcriptOfRow } from './voice-call-store-rows'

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

export function getLatestCallForVoiceSession(
  db: SyncDatabase,
  voiceSessionId: string
): VoiceCallRecord | null {
  const row = db
    .prepare(
      'SELECT * FROM voice_calls WHERE voice_session_id = ? ORDER BY started_at DESC LIMIT 1'
    )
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
