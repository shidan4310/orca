import type {
  VoiceDelegationAck,
  VoiceDelegationAppendEvent,
  VoiceDelegationCancellation,
  VoiceDelegationRequest
} from './voice-delegation-protocol'
import type { VoiceProviderPrompt } from './voice-provider-prompt'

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

export const VOICE_TRANSCRIPT_SPEAKERS = [
  'user',
  'assistant',
  'system',
  'tool',
  'delegation'
] as const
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
  /** Estimated voice-only rate (¥0.25/min documented for MOSS-Live-1.1 active audio; reconciled by receipts where available). */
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
  requiredSource: VoicePendingActionDecisionSource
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

export type VoiceMossGrantProtocol = {
  version: string
  audio: string
  data_channel_profile?: string
  trickle_ice?: boolean
  max_connection_seconds?: number
}

export type VoiceMossGrant = {
  protocol: VoiceMossGrantProtocol
  connect_credential: string
  rtc_configuration: Record<string, unknown>
  expires_in?: number
  pending_control_credential?: string
}

export const VOICE_CLIENT_CALL_STATES = ['active', 'recovering', 'disconnected', 'ended'] as const
export type VoiceClientCallState = (typeof VOICE_CLIENT_CALL_STATES)[number]

export type VoiceCallReceipt = {
  sessionId: string
  audioDurationMs?: number
  videoDurationMs?: number
  webSearchCount?: number
}

export type VoiceCallClientEvent =
  | {
      kind: 'state'
      state: VoiceClientCallState
      reason?: string
      mossSessionId?: string
    }
  | {
      kind: 'transcript'
      speaker: 'user' | 'assistant'
      text: string
      final: boolean
      delegationId?: string
      itemId?: string
    }
  | {
      kind: 'interruption'
      runId?: string
      turnId?: string
    }
  | {
      kind: 'usage'
      audioDurationMs: number
      videoDurationMs?: number
      webSearchCount?: number
      mossSessionId?: string
    }
  | {
      kind: 'error'
      code: string
      message?: string
      retryable?: boolean
    }
  | {
      kind: 'delegation_created'
      delegation: VoiceDelegationRequest
    }
  | {
      kind: 'delegation_cancelled'
      cancellation: VoiceDelegationCancellation
    }
  | {
      kind: 'delegation_ack'
      ack: VoiceDelegationAck
    }
  | {
      kind: 'closed'
      reason?: VoiceCallEndReason
      receipt?: VoiceCallReceipt
    }

export type VoiceCallServerEvent =
  | {
      type: 'ready'
      call: VoiceCallRecord
      transcript: VoiceTranscriptEvent[]
      pendingAction?: VoicePendingAction | null
      providerPrompts?: VoiceProviderPrompt[]
      providerPrompt?: VoiceProviderPrompt | null
    }
  | { type: 'call'; call: VoiceCallRecord }
  | { type: 'transcript'; event: VoiceTranscriptEvent }
  | { type: 'interruption'; callId: string; runId?: string; turnId?: string }
  | {
      type: 'cap_warning'
      callId: string
      cap: VoiceCallCap
      call: VoiceCallRecord
      elapsedMs: number
      estimatedCostCny: number
    }
  | { type: 'end_requested'; callId: string; reason: VoiceCallEndReason }
  | { type: 'ended'; call: VoiceCallRecord }
  | { type: 'pending_action'; action: VoicePendingAction }
  | {
      type: 'provider_prompt'
      callId: string
      prompt: VoiceProviderPrompt | null
      prompts: VoiceProviderPrompt[]
    }
  | { type: 'delegation_append'; callId: string; event: VoiceDelegationAppendEvent }
  | { type: 'error'; callId: string; code: string; message?: string; retryable?: boolean }

export type VoiceCallStartResult = {
  call: VoiceCallRecord
  botName: string
  grant: VoiceMossGrant
  model: string
  apiBaseUrl: string
}

export type VoiceCallResumeGrantResult = {
  grant: VoiceMossGrant
  model: string
  expiresAt: number | null
  apiBaseUrl: string
}

/** Safe error metadata for a failed resume grant; never contains keys or control credentials. */
export type VoiceResumeGrantErrorData = {
  retryable: boolean
  status: number | null
  retryAfterMs: number | null
  providerCode: string | null
}

export type VoiceThreadCallRecord = {
  call: VoiceCallRecord
  transcript: VoiceTranscriptEvent[]
  pendingActions: VoicePendingAction[]
  audit: VoiceActionAuditEntry[]
}

export type VoiceThreadHistory = {
  botId: string
  voiceSessionId: string
  calls: VoiceThreadCallRecord[]
}

export type VoiceCallClientEventInput = {
  callId: string
  seq: number
  at?: number
  event: VoiceCallClientEvent
}

export { estimateVoiceCallCostCny, evaluateVoiceCallCaps } from './voice-call-caps'
