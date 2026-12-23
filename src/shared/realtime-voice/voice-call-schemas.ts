import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  VOICE_ACTION_AUDIT_OUTCOMES,
  VOICE_CLIENT_CALL_STATES,
  VOICE_CALL_END_REASONS,
  VOICE_CALL_ORIGINS,
  VOICE_CALL_STATES,
  VOICE_PENDING_ACTION_DECISION_SOURCES,
  VOICE_PENDING_ACTION_RISKS,
  VOICE_PENDING_ACTION_STATUSES,
  VOICE_TRANSCRIPT_SPEAKERS
} from './voice-call-types'
import { VOICE_DELEGATION_ACK_ACTIONS } from './voice-delegation-protocol'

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

export const VoiceMossGrantSchema = lazyZodSchema(() =>
  z.object({
    protocol: z.object({
      version: z.string().min(1).max(64),
      audio: z.string().min(1).max(64),
      data_channel_profile: z.string().min(1).max(64).optional(),
      trickle_ice: z.boolean().optional(),
      max_connection_seconds: z.number().finite().positive().optional()
    }),
    connect_credential: z.string().min(1).max(4096),
    rtc_configuration: z.record(z.string(), z.unknown()),
    expires_in: z.number().finite().positive().optional(),
    pending_control_credential: z.string().min(1).max(4096).optional()
  })
)

const VoiceCallReceiptSchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(1).max(256),
    audioDurationMs: z.number().finite().nonnegative().optional(),
    videoDurationMs: z.number().finite().nonnegative().optional(),
    webSearchCount: z.number().finite().nonnegative().optional()
  })
)

export const VoiceCallClientEventSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('state'),
      state: z.enum(VOICE_CLIENT_CALL_STATES),
      reason: z.string().max(256).optional(),
      mossSessionId: z.string().min(1).max(256).optional()
    }),
    z.object({
      kind: z.literal('transcript'),
      speaker: z.enum(['user', 'assistant']),
      text: z.string().max(100_000),
      final: z.boolean(),
      delegationId: NonEmptyText.optional(),
      itemId: NonEmptyText.optional()
    }),
    z.object({
      kind: z.literal('interruption'),
      runId: NonEmptyText.optional(),
      turnId: NonEmptyText.optional()
    }),
    z.object({
      kind: z.literal('usage'),
      audioDurationMs: z.number().finite().nonnegative(),
      videoDurationMs: z.number().finite().nonnegative().optional(),
      webSearchCount: z.number().finite().nonnegative().optional(),
      mossSessionId: NonEmptyText.optional()
    }),
    z.object({
      kind: z.literal('error'),
      code: z.string().min(1).max(128),
      message: z.string().max(500).optional(),
      retryable: z.boolean().optional()
    }),
    z.object({
      kind: z.literal('delegation_created'),
      delegation: z.object({
        delegationId: z.string().min(1).max(256),
        objective: z.string().min(1).max(2000),
        purpose: z.enum(['task', 'reasoning']),
        context: z
          .array(
            z.object({
              role: z.string().min(1).max(64),
              content: z.string().max(600)
            })
          )
          .max(6),
        eventId: z.string().max(512).optional(),
        timeoutMs: z.number().int().min(0).max(2_147_483_647).optional(),
        ownerTurnId: z.string().max(256).optional(),
        offsetMs: z.number().finite().min(0).optional()
      })
    }),
    z.object({
      kind: z.literal('delegation_cancelled'),
      cancellation: z.object({
        delegationId: z.string().min(1).max(256),
        reason: z.string().max(512).optional(),
        eventId: z.string().max(512).optional()
      })
    }),
    z.object({
      kind: z.literal('delegation_ack'),
      ack: z.object({
        action: z.enum(VOICE_DELEGATION_ACK_ACTIONS),
        clientEventId: z.string().min(1).max(512),
        delegationId: z.string().max(256).optional()
      })
    }),
    z.object({
      kind: z.literal('closed'),
      reason: z.enum(VOICE_CALL_END_REASONS).optional(),
      receipt: VoiceCallReceiptSchema.optional()
    })
  ])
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
    requiredSource: z.enum(VOICE_PENDING_ACTION_DECISION_SOURCES),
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
