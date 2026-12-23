import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import SyncDatabase from '../sqlite/sync-database'
import { hardenSqliteDatabaseFiles } from '../sqlite/harden-database-files'
import type {
  VoiceActionAuditEntry,
  VoiceCallEndReason,
  VoiceCallRecord,
  VoiceCallState,
  VoicePendingAction,
  VoicePendingActionDecisionSource,
  VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import { VOICE_CALLS_SCHEMA, callOfRow } from './voice-call-store-rows'
import {
  appendActionAudit,
  appendTranscriptEvent,
  listActionAudit,
  listTranscriptEvents,
  deleteCall,
  deleteCallsForBot,
  deleteCallsForVoiceSession,
  getActiveCallForVoiceSession,
  getLatestCallForVoiceSession,
  listCallsForVoiceSession,
  updateVoiceSessionId
} from './voice-call-store-records'
import {
  completePendingAction,
  createPendingAction,
  decidePendingAction,
  expirePendingAction,
  expirePendingActions,
  getOpenPendingActionForCall,
  getPendingAction,
  listOpenPendingActions,
  listPendingActions
} from './voice-call-store-pending-records'
import { appendDelegationTranscript } from './voice-call-store-delegation-records'
import { recoverOrphanedCalls } from './voice-call-store-recovery'

export function voiceCallStoreFile(userDataPath: string): string {
  return join(userDataPath, 'voice-calls.sqlite')
}

export class VoiceCallStore {
  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): VoiceCallStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path, { timeout: 5000 })
    db.exec(`
      PRAGMA auto_vacuum = INCREMENTAL;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA journal_size_limit = 8388608;
      PRAGMA temp_store = MEMORY;
    `)
    db.exec(VOICE_CALLS_SCHEMA)
    const pendingColumns = db.prepare(`PRAGMA table_info(voice_pending_actions)`).all()
    if (!pendingColumns.some((column) => column.name === 'required_source')) {
      db.exec(
        `ALTER TABLE voice_pending_actions ADD COLUMN required_source TEXT NOT NULL DEFAULT 'voice'`
      )
    }
    hardenSqliteDatabaseFiles(path)
    return new VoiceCallStore(db)
  }

  dispose(): void {
    this.db.close()
  }

  createCall(call: VoiceCallRecord): VoiceCallRecord | null {
    const rows = this.db
      .prepare(
        `INSERT INTO voice_calls (call_id, bot_id, host_id, origin, voice_session_id, moss_session_id,
           state, model, max_duration_minutes, max_cost_cny, cny_per_minute, started_at, updated_at,
           ended_at, duration_ms, estimated_cost_cny, end_reason, last_error_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO NOTHING RETURNING *`
      )
      .all(
        call.callId,
        call.botId,
        call.hostId,
        call.origin,
        call.voiceSessionId,
        call.mossSessionId,
        call.state,
        call.model,
        call.caps.maxDurationMinutes,
        call.caps.maxCostCny,
        call.caps.cnyPerMinute,
        call.startedAt,
        call.updatedAt,
        call.endedAt,
        call.durationMs,
        call.estimatedCostCny,
        call.endReason,
        call.lastErrorCode
      )
    return rows[0] ? callOfRow(rows[0]) : null
  }

  getCall(callId: string): VoiceCallRecord | null {
    const row = this.db.prepare(`SELECT * FROM voice_calls WHERE call_id = ?`).get(callId)
    return row ? callOfRow(row) : null
  }

  getActiveCallForBot(botId: string): VoiceCallRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM voice_calls WHERE bot_id = ? AND ended_at IS NULL LIMIT 1`)
      .get(botId)
    return row ? callOfRow(row) : null
  }

  listActiveCalls(): VoiceCallRecord[] {
    return this.db
      .prepare(`SELECT * FROM voice_calls WHERE ended_at IS NULL ORDER BY started_at`)
      .all()
      .flatMap((row) => callOfRow(row) ?? [])
  }

  getActiveCallForVoiceSession(voiceSessionId: string): VoiceCallRecord | null {
    return getActiveCallForVoiceSession(this.db, voiceSessionId)
  }

  getLatestCallForVoiceSession(voiceSessionId: string): VoiceCallRecord | null {
    return getLatestCallForVoiceSession(this.db, voiceSessionId)
  }

  listCallsForVoiceSession(voiceSessionId: string): VoiceCallRecord[] {
    return listCallsForVoiceSession(this.db, voiceSessionId)
  }

  updateVoiceSessionId(callId: string, voiceSessionId: string, updatedAt = Date.now()): boolean {
    return updateVoiceSessionId(this.db, callId, voiceSessionId, updatedAt)
  }

  listCallsForBot(botId: string, limit = 100): VoiceCallRecord[] {
    const capped = Math.max(1, Math.floor(limit))
    return this.db
      .prepare(`SELECT * FROM voice_calls WHERE bot_id = ? ORDER BY started_at DESC LIMIT ?`)
      .all(botId, capped)
      .flatMap((row) => callOfRow(row) ?? [])
  }

  setMossSessionId(callId: string, mossSessionId: string, updatedAt = Date.now()): boolean {
    return (
      this.db
        .prepare(
          `UPDATE voice_calls SET moss_session_id = ?, updated_at = ?
           WHERE call_id = ? AND ended_at IS NULL`
        )
        .run(mossSessionId, updatedAt, callId).changes > 0
    )
  }

  updateCallState(
    callId: string,
    state: VoiceCallState,
    updatedAt = Date.now(),
    lastErrorCode: string | null = null
  ): boolean {
    if (state === 'ended') {
      throw new Error('Use finishCall to end a voice call')
    }
    return (
      this.db
        .prepare(
          `UPDATE voice_calls SET state = ?, updated_at = ?, last_error_code = ?
           WHERE call_id = ? AND ended_at IS NULL`
        )
        .run(state, updatedAt, lastErrorCode, callId).changes > 0
    )
  }

  updateCallProgress(
    callId: string,
    progress: { durationMs: number; estimatedCostCny: number; updatedAt?: number }
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE voice_calls SET duration_ms = ?, estimated_cost_cny = ?, updated_at = ?
           WHERE call_id = ? AND ended_at IS NULL`
        )
        .run(
          Math.max(0, Math.floor(progress.durationMs)),
          Math.max(0, progress.estimatedCostCny),
          progress.updatedAt ?? Date.now(),
          callId
        ).changes > 0
    )
  }

  finishCall(
    callId: string,
    finish: {
      endReason: VoiceCallEndReason
      endedAt: number
      durationMs: number
      estimatedCostCny: number
      lastErrorCode?: string | null
    }
  ): VoiceCallRecord | null {
    const row = this.db
      .prepare(
        `UPDATE voice_calls
            SET state = 'ended', ended_at = ?, end_reason = ?, duration_ms = ?,
                estimated_cost_cny = ?, updated_at = ?, last_error_code = COALESCE(?, last_error_code)
          WHERE call_id = ? AND ended_at IS NULL
          RETURNING *`
      )
      .get(
        finish.endedAt,
        finish.endReason,
        Math.max(0, Math.floor(finish.durationMs)),
        Math.max(0, finish.estimatedCostCny),
        finish.endedAt,
        finish.lastErrorCode ?? null,
        callId
      )
    return row ? callOfRow(row) : null
  }

  recoverOrphanedCalls(
    now = Date.now(),
    endReason: VoiceCallEndReason = 'orphan_recovered'
  ): VoiceCallRecord[] {
    return recoverOrphanedCalls(this.db, now, endReason)
  }

  appendTranscriptEvent(event: VoiceTranscriptEvent): boolean {
    return appendTranscriptEvent(this.db, event)
  }

  appendDelegationTranscript(input: {
    callId: string
    delegationId: string
    text: string
    at: number
  }): VoiceTranscriptEvent | null {
    return appendDelegationTranscript(this.db, input)
  }

  listTranscriptEvents(
    callId: string,
    options: { afterSeq?: number; limit?: number } = {}
  ): VoiceTranscriptEvent[] {
    return listTranscriptEvents(this.db, callId, options)
  }

  createPendingAction(action: VoicePendingAction): VoicePendingAction | null {
    return createPendingAction(this.db, action)
  }

  getPendingAction(id: string): VoicePendingAction | null {
    return getPendingAction(this.db, id)
  }

  listPendingActions(callId: string): VoicePendingAction[] {
    return listPendingActions(this.db, callId)
  }

  getOpenPendingActionForCall(callId: string): VoicePendingAction | null {
    return getOpenPendingActionForCall(this.db, callId)
  }

  listOpenPendingActions(): VoicePendingAction[] {
    return listOpenPendingActions(this.db)
  }

  decidePendingAction(
    id: string,
    decision: {
      status: 'approved' | 'denied'
      source: VoicePendingActionDecisionSource
      decidedAt: number
    }
  ): VoicePendingAction | null {
    return decidePendingAction(this.db, id, decision)
  }

  expirePendingActions(now = Date.now(), callId?: string): number {
    return expirePendingActions(this.db, now, callId)
  }

  expirePendingAction(id: string, at = Date.now()): VoicePendingAction | null {
    return expirePendingAction(this.db, id, at)
  }

  completePendingAction(
    id: string,
    status: 'executed' | 'failed',
    completedAt: number,
    error: string | null = null
  ): VoicePendingAction | null {
    return completePendingAction(this.db, id, status, completedAt, error)
  }

  appendActionAudit(entry: Omit<VoiceActionAuditEntry, 'id'>): VoiceActionAuditEntry {
    return appendActionAudit(this.db, entry)
  }

  listActionAudit(callId: string): VoiceActionAuditEntry[] {
    return listActionAudit(this.db, callId)
  }

  /** Removes one call and its transcript, pending actions and audit rows. */
  deleteCall(callId: string): boolean {
    return deleteCall(this.db, callId)
  }

  /** Removes all voice records for a deleted bot. */
  deleteCallsForBot(botId: string): number {
    return deleteCallsForBot(this.db, botId)
  }

  deleteCallsForVoiceSession(voiceSessionId: string): number {
    return deleteCallsForVoiceSession(this.db, voiceSessionId)
  }
}
