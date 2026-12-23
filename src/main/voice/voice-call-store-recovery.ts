import type SyncDatabase from '../sqlite/sync-database'
import {
  estimateVoiceCallCostCny,
  type VoiceCallEndReason,
  type VoiceCallRecord
} from '../../shared/realtime-voice/voice-call-types'
import { callOfRow } from './voice-call-store-rows'

/** Startup recovery: active calls left behind by a dead process become ended. */
export function recoverOrphanedCalls(
  db: SyncDatabase,
  now: number,
  endReason: VoiceCallEndReason
): VoiceCallRecord[] {
  const active = db
    .prepare(`SELECT * FROM voice_calls WHERE ended_at IS NULL ORDER BY started_at`)
    .all()
    .flatMap((row) => callOfRow(row) ?? [])
  if (active.length === 0) {
    return []
  }
  const recovered: VoiceCallRecord[] = []
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const call of active) {
      const durationMs = Math.max(call.durationMs, now - call.startedAt)
      const estimatedCostCny = Math.max(
        call.estimatedCostCny,
        estimateVoiceCallCostCny(durationMs, call.caps)
      )
      const row = db
        .prepare(
          `UPDATE voice_calls
              SET state = 'ended', ended_at = ?, end_reason = ?, duration_ms = ?,
                  estimated_cost_cny = ?, updated_at = ?
            WHERE call_id = ? AND ended_at IS NULL RETURNING *`
        )
        .get(now, endReason, Math.floor(durationMs), estimatedCostCny, now, call.callId)
      const ended = row ? callOfRow(row) : null
      if (ended) {
        recovered.push(ended)
      }
    }
    db.exec('COMMIT')
    return recovered
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
}
