export const MOSS_REALTIME_MODEL = 'moss-live-1.1'
export const MOSS_REALTIME_API_BASE_URL = 'https://api.mosi.cn'

export const VOICE_CALL_ORIGINS = ['macos-desktop'] as const
export type VoiceCallOrigin = (typeof VOICE_CALL_ORIGINS)[number]

export const VOICE_CALL_STATES = ['starting', 'active', 'reconnecting', 'ending', 'ended'] as const
export type VoiceCallState = (typeof VOICE_CALL_STATES)[number]

export const VOICE_CALL_END_REASONS = [
  'user_hangup',
  'duration_cap',
  'cost_cap',
  'renderer_lost',
  'bot_deleted',
  'bot_paused',
  'app_quit',
  'provider_error',
  'reconnect_window_expired',
  'orphan_recovered'
] as const
export type VoiceCallEndReason = (typeof VOICE_CALL_END_REASONS)[number]

export const VOICE_TRANSCRIPT_SPEAKERS = ['user', 'assistant', 'system', 'tool'] as const
export type VoiceTranscriptSpeaker = (typeof VOICE_TRANSCRIPT_SPEAKERS)[number]

export const VOICE_PENDING_ACTION_RISKS = ['read', 'mutate', 'destructive'] as const
export type VoicePendingActionRisk = (typeof VOICE_PENDING_ACTION_RISKS)[number]

export const VOICE_PENDING_ACTION_STATUSES = [
  'pending',
  'approved',
  'denied',
  'expired',
  'executed',
  'failed'
] as const
export type VoicePendingActionStatus = (typeof VOICE_PENDING_ACTION_STATUSES)[number]

export const VOICE_PENDING_ACTION_DECISION_SOURCES = ['voice', 'ui'] as const
export type VoicePendingActionDecisionSource =
  (typeof VOICE_PENDING_ACTION_DECISION_SOURCES)[number]

export const VOICE_ACTION_AUDIT_OUTCOMES = [
  'allowed',
  'refused',
  'pending',
  'approved',
  'denied',
  'expired',
  'executed',
  'failed'
] as const
export type VoiceActionAuditOutcome = (typeof VOICE_ACTION_AUDIT_OUTCOMES)[number]

export const VOICE_CALL_CAP_WARNING_RATIO = 0.8
export const VOICE_PENDING_ACTION_TTL_MS = 60_000

export type VoiceCallCapSnapshot = {
  maxDurationMinutes: number
  maxCostCny: number
  /** Conservative estimate used until MOSS usage pricing is verified. */
  cnyPerMinute: number
}

export type VoiceCallRecord = {
  callId: string
  botId: string
  hostId: string
  origin: VoiceCallOrigin
  /** The bot-home structured session that runs delegated work for this call. */
  voiceSessionId: string
  mossSessionId: string | null
  state: VoiceCallState
  caps: VoiceCallCapSnapshot
  model: string
  startedAt: number
  updatedAt: number
  endedAt: number | null
  durationMs: number
  estimatedCostCny: number
  endReason: VoiceCallEndReason | null
  lastErrorCode: string | null
}

export type VoiceTranscriptEvent = {
  callId: string
  seq: number
  at: number
  speaker: VoiceTranscriptSpeaker
  text: string
  final: boolean
  delegationId?: string
  itemId?: string
}

export type VoicePendingAction = {
  id: string
  callId: string
  botId: string
  voiceSessionId: string
  turnId: string | null
  kind: string
  risk: VoicePendingActionRisk
  summary: string
  argsDigest: string
  expiresAt: number
  status: VoicePendingActionStatus
  decisionSource: VoicePendingActionDecisionSource | null
  decidedAt: number | null
  executedAt: number | null
  error: string | null
  createdAt: number
  updatedAt: number
}

export type VoiceActionAuditEntry = {
  id: number
  callId: string
  botId: string
  voiceSessionId: string
  turnId: string | null
  pendingActionId: string | null
  kind: string
  risk: VoicePendingActionRisk
  argsDigest: string | null
  summary: string | null
  outcome: VoiceActionAuditOutcome
  source: VoicePendingActionDecisionSource | null
  error: string | null
  at: number
}

export type VoiceCallCap = 'duration' | 'cost'

export type VoiceCallCapEvaluation = {
  status: 'ok' | 'warning' | 'cap_reached'
  reachedCap: VoiceCallCap | null
  warnings: readonly VoiceCallCap[]
  elapsedMs: number
  estimatedCostCny: number
}

export function estimateVoiceCallCostCny(elapsedMs: number, caps: VoiceCallCapSnapshot): number {
  const minutes = Math.max(0, elapsedMs) / 60_000
  return Math.max(0, minutes * caps.cnyPerMinute)
}

export function evaluateVoiceCallCaps(input: {
  elapsedMs: number
  estimatedCostCny: number
  caps: VoiceCallCapSnapshot
  warningRatio?: number
}): VoiceCallCapEvaluation {
  const elapsedMs = Math.max(0, input.elapsedMs)
  const estimatedCostCny = Math.max(0, input.estimatedCostCny)
  const warningRatio = input.warningRatio ?? VOICE_CALL_CAP_WARNING_RATIO
  const durationLimitMs = input.caps.maxDurationMinutes * 60_000
  let reachedCap: VoiceCallCap | null = null
  if (elapsedMs >= durationLimitMs) {
    reachedCap = 'duration'
  } else if (estimatedCostCny >= input.caps.maxCostCny) {
    reachedCap = 'cost'
  }
  const warnings: VoiceCallCap[] = []
  if (!reachedCap) {
    if (elapsedMs >= durationLimitMs * warningRatio) {
      warnings.push('duration')
    }
    if (estimatedCostCny >= input.caps.maxCostCny * warningRatio) {
      warnings.push('cost')
    }
  }
  let status: VoiceCallCapEvaluation['status'] = 'ok'
  if (reachedCap) {
    status = 'cap_reached'
  } else if (warnings.length > 0) {
    status = 'warning'
  }
  return {
    status,
    reachedCap,
    warnings,
    elapsedMs,
    estimatedCostCny
  }
}
