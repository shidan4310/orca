import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  VOICE_ACTION_AUDIT_OUTCOMES,
  VOICE_CALL_END_REASONS,
  VOICE_CALL_ORIGINS,
  VOICE_CALL_STATES,
  VOICE_PENDING_ACTION_DECISION_SOURCES,
  VOICE_PENDING_ACTION_RISKS,
  VOICE_PENDING_ACTION_STATUSES,
  VOICE_TRANSCRIPT_SPEAKERS
} from './voice-call-types'

const NonEmptyText = lazyZodSchema(() => z.string().min(1).max(512))
const Timestamp = lazyZodSchema(() => z.number().int().nonnegative())

export const VoiceCallCapSnapshotSchema = lazyZodSchema(() =>
  z.object({
    maxDurationMinutes: z.number().finite().min(1).max(240),
    maxCostCny: z.number().finite().positive().max(10_000),
    cnyPerMinute: z.number().finite().positive().max(1_000)
  })
)

export const VoiceCallRecordSchema = lazyZodSchema(() =>
  z.object({
    callId: NonEmptyText,
    botId: NonEmptyText,
    hostId: NonEmptyText,
    origin: z.enum(VOICE_CALL_ORIGINS),
    voiceSessionId: NonEmptyText,
    mossSessionId: NonEmptyText.nullable(),
    state: z.enum(VOICE_CALL_STATES),
    caps: VoiceCallCapSnapshotSchema,
    model: NonEmptyText,
    startedAt: Timestamp,
    updatedAt: Timestamp,
    endedAt: Timestamp.nullable(),
    durationMs: z.number().int().nonnegative(),
    estimatedCostCny: z.number().finite().nonnegative(),
    endReason: z.enum(VOICE_CALL_END_REASONS).nullable(),
    lastErrorCode: z.string().max(128).nullable()
  })
)

export const VoiceTranscriptEventSchema = lazyZodSchema(() =>
  z.object({
    callId: NonEmptyText,
    seq: z.number().int().nonnegative(),
    at: Timestamp,
    speaker: z.enum(VOICE_TRANSCRIPT_SPEAKERS),
    text: z.string().max(100_000),
    final: z.boolean(),
    delegationId: NonEmptyText.optional(),
    itemId: NonEmptyText.optional()
  })
)

export const VoicePendingActionSchema = lazyZodSchema(() =>
  z.object({
    id: NonEmptyText,
    callId: NonEmptyText,
    botId: NonEmptyText,
    voiceSessionId: NonEmptyText,
    turnId: NonEmptyText.nullable(),
    kind: NonEmptyText,
    risk: z.enum(VOICE_PENDING_ACTION_RISKS),
    summary: z.string().max(10_000),
    argsDigest: NonEmptyText,
    expiresAt: Timestamp,
    status: z.enum(VOICE_PENDING_ACTION_STATUSES),
    decisionSource: z.enum(VOICE_PENDING_ACTION_DECISION_SOURCES).nullable(),
    decidedAt: Timestamp.nullable(),
    executedAt: Timestamp.nullable(),
    error: z.string().max(2_000).nullable(),
    createdAt: Timestamp,
    updatedAt: Timestamp
  })
)

export const VoiceActionAuditEntrySchema = lazyZodSchema(() =>
  z.object({
    id: z.number().int().nonnegative(),
    callId: NonEmptyText,
    botId: NonEmptyText,
    voiceSessionId: NonEmptyText,
    turnId: NonEmptyText.nullable(),
    pendingActionId: NonEmptyText.nullable(),
    kind: NonEmptyText,
    risk: z.enum(VOICE_PENDING_ACTION_RISKS),
    argsDigest: z.string().max(256).nullable(),
    summary: z.string().max(10_000).nullable(),
    outcome: z.enum(VOICE_ACTION_AUDIT_OUTCOMES),
    source: z.enum(VOICE_PENDING_ACTION_DECISION_SOURCES).nullable(),
    error: z.string().max(2_000).nullable(),
    at: Timestamp
  })
)
