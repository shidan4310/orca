import type SyncDatabase from '../sqlite/sync-database'
import type { VoiceTranscriptEvent } from '../../shared/realtime-voice/voice-call-types'

/** Backend-owned delegation rows use a high seq range so renderer client events (0-based) never collide. */
const DELEGATION_SEQ_BASE = 1_000_000_000

export function appendDelegationTranscript(
  db: SyncDatabase,
  input: {
    callId: string
    delegationId: string
    text: string
    at: number
  }
): VoiceTranscriptEvent | null {
  if (!db.prepare('SELECT 1 FROM voice_calls WHERE call_id = ?').get(input.callId)) {
    return null
  }
  const row = db
    .prepare(
      `SELECT COALESCE(MAX(seq), ?) + 1 AS next_seq
         FROM voice_transcript_events
        WHERE call_id = ? AND seq >= ?`
    )
    .get(DELEGATION_SEQ_BASE, input.callId, DELEGATION_SEQ_BASE)
  const raw = row?.next_seq
  const next =
    typeof raw === 'number' ? raw : typeof raw === 'bigint' ? Number(raw) : DELEGATION_SEQ_BASE + 1
  const event: VoiceTranscriptEvent = {
    callId: input.callId,
    seq: next,
    at: input.at,
    speaker: 'delegation',
    text: input.text,
    final: true,
    delegationId: input.delegationId
  }
  const saved = db
    .prepare(
      `INSERT INTO voice_transcript_events
        (call_id, seq, at, speaker, text, final, delegation_id, item_id)
       VALUES (?, ?, ?, ?, ?, 1, ?, NULL)
       ON CONFLICT DO NOTHING`
    )
    .run(event.callId, event.seq, event.at, event.speaker, event.text, input.delegationId)
  return saved.changes > 0 ? event : null
}
