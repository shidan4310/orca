import type { SqliteRow } from '../sqlite/sqlite-statement'
import {
  VOICE_ACTION_AUDIT_OUTCOMES,
  VOICE_CALL_END_REASONS,
  VOICE_CALL_ORIGINS,
  VOICE_CALL_STATES,
  VOICE_PENDING_ACTION_DECISION_SOURCES,
  VOICE_PENDING_ACTION_RISKS,
  VOICE_PENDING_ACTION_STATUSES,
  VOICE_TRANSCRIPT_SPEAKERS,
  type VoiceActionAuditEntry,
  type VoiceCallEndReason,
  type VoiceCallRecord,
  type VoicePendingAction,
  type VoicePendingActionDecisionSource,
  type VoicePendingActionRisk,
  type VoicePendingActionStatus,
  type VoiceTranscriptEvent,
  type VoiceTranscriptSpeaker
} from '../../shared/realtime-voice/voice-call-types'

export const VOICE_CALLS_SCHEMA = `
CREATE TABLE IF NOT EXISTS voice_calls (
  call_id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  host_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  voice_session_id TEXT NOT NULL,
  moss_session_id TEXT,
  state TEXT NOT NULL,
  model TEXT NOT NULL,
  max_duration_minutes REAL NOT NULL,
  max_cost_cny REAL NOT NULL,
  cny_per_minute REAL NOT NULL,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  estimated_cost_cny REAL NOT NULL DEFAULT 0,
  end_reason TEXT,
  last_error_code TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS voice_calls_one_active_per_bot
  ON voice_calls (bot_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_voice_calls_bot_started
  ON voice_calls (bot_id, started_at DESC);
CREATE TABLE IF NOT EXISTS voice_transcript_events (
  call_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  speaker TEXT NOT NULL,
  text TEXT NOT NULL,
  final INTEGER NOT NULL DEFAULT 0,
  delegation_id TEXT,
  item_id TEXT,
  PRIMARY KEY (call_id, seq)
);
CREATE TABLE IF NOT EXISTS voice_pending_actions (
  id TEXT PRIMARY KEY,
  call_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  voice_session_id TEXT NOT NULL,
  turn_id TEXT,
  kind TEXT NOT NULL,
  risk TEXT NOT NULL,
  summary TEXT NOT NULL,
  args_digest TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  decision_source TEXT,
  decided_at INTEGER,
  executed_at INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_voice_pending_actions_call
  ON voice_pending_actions (call_id, created_at);
CREATE TABLE IF NOT EXISTS voice_action_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  call_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  voice_session_id TEXT NOT NULL,
  turn_id TEXT,
  pending_action_id TEXT,
  kind TEXT NOT NULL,
  risk TEXT NOT NULL,
  args_digest TEXT,
  summary TEXT,
  outcome TEXT NOT NULL,
  source TEXT,
  error TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_voice_action_audit_call
  ON voice_action_audit (call_id, at);
`

function text(row: SqliteRow, column: string): string {
  const value = row[column]
  return typeof value === 'string' ? value : String(value ?? '')
}

function nullableText(row: SqliteRow, column: string): string | null {
  const value = row[column]
  return typeof value === 'string' ? value : null
}

function integer(row: SqliteRow, column: string): number {
  const value = row[column]
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : 0
}

function nullableInteger(row: SqliteRow, column: string): number | null {
  const value = row[column]
  if (typeof value === 'number') {
    return value
  }
  return typeof value === 'bigint' ? Number(value) : null
}

function real(row: SqliteRow, column: string): number {
  const value = row[column]
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : 0
}

function oneOf<T extends string>(values: readonly T[], value: unknown): T | null {
  return values.find((entry) => entry === value) ?? null
}

export function callOfRow(row: SqliteRow): VoiceCallRecord | null {
  const origin = oneOf(VOICE_CALL_ORIGINS, row.origin)
  const state = oneOf(VOICE_CALL_STATES, row.state)
  const endReason = row.end_reason === null ? null : oneOf(VOICE_CALL_END_REASONS, row.end_reason)
  if (!origin || !state || (row.end_reason !== null && !endReason)) {
    return null
  }
  return {
    callId: text(row, 'call_id'),
    botId: text(row, 'bot_id'),
    hostId: text(row, 'host_id'),
    origin,
    voiceSessionId: text(row, 'voice_session_id'),
    mossSessionId: nullableText(row, 'moss_session_id'),
    state,
    caps: {
      maxDurationMinutes: real(row, 'max_duration_minutes'),
      maxCostCny: real(row, 'max_cost_cny'),
      cnyPerMinute: real(row, 'cny_per_minute')
    },
    model: text(row, 'model'),
    startedAt: integer(row, 'started_at'),
    updatedAt: integer(row, 'updated_at'),
    endedAt: nullableInteger(row, 'ended_at'),
    durationMs: integer(row, 'duration_ms'),
    estimatedCostCny: real(row, 'estimated_cost_cny'),
    endReason: endReason as VoiceCallEndReason | null,
    lastErrorCode: nullableText(row, 'last_error_code')
  }
}

export function transcriptOfRow(row: SqliteRow): VoiceTranscriptEvent | null {
  const speaker = oneOf(VOICE_TRANSCRIPT_SPEAKERS, row.speaker)
  if (!speaker) {
    return null
  }
  const delegationId = nullableText(row, 'delegation_id')
  const itemId = nullableText(row, 'item_id')
  return {
    callId: text(row, 'call_id'),
    seq: integer(row, 'seq'),
    at: integer(row, 'at'),
    speaker: speaker as VoiceTranscriptSpeaker,
    text: text(row, 'text'),
    final: integer(row, 'final') !== 0,
    ...(delegationId ? { delegationId } : {}),
    ...(itemId ? { itemId } : {})
  }
}

export function pendingActionOfRow(row: SqliteRow): VoicePendingAction | null {
  const risk = oneOf(VOICE_PENDING_ACTION_RISKS, row.risk)
  const status = oneOf(VOICE_PENDING_ACTION_STATUSES, row.status)
  const decisionSource =
    row.decision_source === null
      ? null
      : oneOf(VOICE_PENDING_ACTION_DECISION_SOURCES, row.decision_source)
  if (!risk || !status || (row.decision_source !== null && !decisionSource)) {
    return null
  }
  return {
    id: text(row, 'id'),
    callId: text(row, 'call_id'),
    botId: text(row, 'bot_id'),
    voiceSessionId: text(row, 'voice_session_id'),
    turnId: nullableText(row, 'turn_id'),
    kind: text(row, 'kind'),
    risk: risk as VoicePendingActionRisk,
    summary: text(row, 'summary'),
    argsDigest: text(row, 'args_digest'),
    expiresAt: integer(row, 'expires_at'),
    status: status as VoicePendingActionStatus,
    decisionSource: decisionSource as VoicePendingActionDecisionSource | null,
    decidedAt: nullableInteger(row, 'decided_at'),
    executedAt: nullableInteger(row, 'executed_at'),
    error: nullableText(row, 'error'),
    createdAt: integer(row, 'created_at'),
    updatedAt: integer(row, 'updated_at')
  }
}

export function auditOfRow(row: SqliteRow): VoiceActionAuditEntry | null {
  const risk = oneOf(VOICE_PENDING_ACTION_RISKS, row.risk)
  const outcome = oneOf(VOICE_ACTION_AUDIT_OUTCOMES, row.outcome)
  const source =
    row.source === null ? null : oneOf(VOICE_PENDING_ACTION_DECISION_SOURCES, row.source)
  if (!risk || !outcome || (row.source !== null && !source)) {
    return null
  }
  return {
    id: integer(row, 'id'),
    callId: text(row, 'call_id'),
    botId: text(row, 'bot_id'),
    voiceSessionId: text(row, 'voice_session_id'),
    turnId: nullableText(row, 'turn_id'),
    pendingActionId: nullableText(row, 'pending_action_id'),
    kind: text(row, 'kind'),
    risk: risk as VoicePendingActionRisk,
    argsDigest: nullableText(row, 'args_digest'),
    summary: nullableText(row, 'summary'),
    outcome,
    source: source as VoicePendingActionDecisionSource | null,
    error: nullableText(row, 'error'),
    at: integer(row, 'at')
  }
}
