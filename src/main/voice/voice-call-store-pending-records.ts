import type SyncDatabase from '../sqlite/sync-database'
import type {
  VoicePendingAction,
  VoicePendingActionDecisionSource
} from '../../shared/realtime-voice/voice-call-types'
import { pendingActionOfRow } from './voice-call-store-rows'

export function createPendingAction(
  db: SyncDatabase,
  action: VoicePendingAction
): VoicePendingAction | null {
  const rows = db
    .prepare(
      `INSERT INTO voice_pending_actions (id, call_id, bot_id, voice_session_id, turn_id, kind, risk,
         summary, args_digest, required_source, expires_at, status, decision_source, decided_at,
         executed_at, error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      action.requiredSource ?? 'voice',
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

export function getOpenPendingActionForCall(
  db: SyncDatabase,
  callId: string
): VoicePendingAction | null {
  const row = db
    .prepare(
      `SELECT * FROM voice_pending_actions
        WHERE call_id = ? AND status IN ('pending', 'approved')
        ORDER BY created_at ASC LIMIT 1`
    )
    .get(callId)
  return row ? pendingActionOfRow(row) : null
}

export function listOpenPendingActions(db: SyncDatabase): VoicePendingAction[] {
  return db
    .prepare(
      `SELECT * FROM voice_pending_actions
        WHERE status IN ('pending', 'approved') ORDER BY created_at ASC`
    )
    .all()
    .flatMap((row) => pendingActionOfRow(row) ?? [])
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

export function expirePendingAction(
  db: SyncDatabase,
  id: string,
  at: number
): VoicePendingAction | null {
  const row = db
    .prepare(
      `UPDATE voice_pending_actions SET status = 'expired', updated_at = ?
        WHERE id = ? AND status IN ('pending', 'approved')
        RETURNING *`
    )
    .get(at, id)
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
