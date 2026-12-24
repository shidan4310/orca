import {
  summarizeVoiceCall,
  VOICE_BOT_CALL_SUMMARY_DEFAULT_LIMIT,
  VOICE_BOT_CALL_SUMMARY_MAX_LIMIT,
  type VoiceBotCallSummaryList
} from '../../shared/realtime-voice/voice-call-summary'
import type { VoiceCallStore } from './voice-call-store'

const SUMMARY_TRANSCRIPT_LIMIT = 10_000
const SUMMARY_CALL_SCAN_FACTOR = 4
const SUMMARY_CALL_SCAN_MAX = 100

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return VOICE_BOT_CALL_SUMMARY_DEFAULT_LIMIT
  }
  return Math.min(VOICE_BOT_CALL_SUMMARY_MAX_LIMIT, Math.max(1, Math.floor(limit)))
}

/** Bounded newest-first voice call summaries with safe delegation/transcript excerpts. */
export function listVoiceCallSummaries(
  store: VoiceCallStore,
  botId: string,
  limit?: number,
  now = Date.now()
): VoiceBotCallSummaryList {
  const capped = normalizeLimit(limit)
  const scanLimit = Math.min(
    SUMMARY_CALL_SCAN_MAX,
    Math.max(capped, capped * SUMMARY_CALL_SCAN_FACTOR)
  )
  const calls = store
    .listCallsForBot(botId, scanLimit)
    .filter((call) => !call.voiceSessionId.startsWith('voice-call:'))
    .slice(0, capped)
    .map((call) =>
      summarizeVoiceCall(
        call,
        store.listTranscriptEvents(call.callId, { limit: SUMMARY_TRANSCRIPT_LIMIT }),
        now
      )
    )
  return { botId, calls }
}
