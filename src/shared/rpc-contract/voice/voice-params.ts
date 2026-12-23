import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  VOICE_PENDING_ACTION_DECISION_SOURCES,
  VOICE_TRANSCRIPT_SPEAKERS
} from '../../realtime-voice/voice-call-types'
import { OptionalString, requiredString } from '../rpc-param-primitives'

export const MOSS_API_KEY_MAX_LENGTH = 1024
export const VOICE_CALL_ID_MAX_LENGTH = 128

const VoiceCallId = requiredString('Missing voice call ID').pipe(
  z.string().max(VOICE_CALL_ID_MAX_LENGTH)
)

export const VoiceMossKeySet = lazyZodSchema(() =>
  z.strictObject({
    apiKey: z.string().trim().min(1).max(MOSS_API_KEY_MAX_LENGTH)
  })
)

export const VoiceCallStart = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot ID'),
    sourceTabId: OptionalString
  })
)

export const VoiceCallHandle = lazyZodSchema(() =>
  z.object({
    callId: VoiceCallId
  })
)

export const VoiceCallEnd = lazyZodSchema(() =>
  z.object({
    callId: VoiceCallId,
    reason: OptionalString
  })
)

export const VoiceCallEventParams = lazyZodSchema(() =>
  z.object({
    callId: VoiceCallId,
    seq: z.number().int().nonnegative(),
    at: z.number().int().nonnegative().optional(),
    kind: z.enum(['transcript', 'state', 'interruption', 'usage', 'error']),
    speaker: z.enum(VOICE_TRANSCRIPT_SPEAKERS).optional(),
    text: z.string().max(100_000).optional(),
    final: z.boolean().optional(),
    delegationId: OptionalString,
    itemId: OptionalString,
    durationMs: z.number().finite().nonnegative().optional(),
    audioDurationMs: z.number().finite().nonnegative().optional(),
    state: z.string().max(64).optional(),
    errorCode: OptionalString
  })
)

export const VoicePendingActionDecide = lazyZodSchema(() =>
  z.object({
    actionId: requiredString('Missing pending action ID'),
    decision: z.enum(['approved', 'denied']),
    source: z.enum(VOICE_PENDING_ACTION_DECISION_SOURCES)
  })
)

export type VoiceCallStartParams = z.infer<typeof VoiceCallStart>
export type VoiceCallEndParams = z.infer<typeof VoiceCallEnd>
export type VoiceCallEventInput = z.infer<typeof VoiceCallEventParams>
export type VoicePendingActionDecideParams = z.infer<typeof VoicePendingActionDecide>
