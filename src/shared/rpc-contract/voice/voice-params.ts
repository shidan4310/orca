import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { VOICE_PENDING_ACTION_DECISION_SOURCES } from '../../realtime-voice/voice-call-types'
import { VoiceCallClientEventSchema } from '../../realtime-voice/voice-call-schemas'
import { OptionalString, requiredString } from '../rpc-param-primitives'

export const MOSS_API_KEY_MAX_LENGTH = 1024
export const VOICE_CALL_ID_MAX_LENGTH = 128

const VoiceCallId = lazyZodSchema(() =>
  requiredString('Missing voice call ID').pipe(z.string().max(VOICE_CALL_ID_MAX_LENGTH))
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
  z.strictObject({
    callId: VoiceCallId,
    reason: z
      .enum([
        'user_hangup',
        'renderer_lost',
        'app_quit',
        'provider_error',
        'reconnect_window_expired'
      ])
      .optional()
  })
)

export const VoiceCallEventParams = lazyZodSchema(() =>
  z.strictObject({
    callId: VoiceCallId,
    seq: z.number().int().nonnegative(),
    at: z.number().int().nonnegative().optional(),
    event: VoiceCallClientEventSchema
  })
)

export const VoiceCallResumeGrantParams = lazyZodSchema(() =>
  z.strictObject({
    callId: VoiceCallId,
    sessionId: z.string().trim().min(1).max(256),
    controlCredential: z.string().min(1).max(4096)
  })
)

export const VoiceCallGetActiveParams = lazyZodSchema(() =>
  z.strictObject({
    botId: requiredString('Missing bot ID')
  })
)

export const VoiceCallSubscribeParams = lazyZodSchema(() =>
  z.strictObject({
    callId: VoiceCallId
  })
)

export const VoiceThreadGet = lazyZodSchema(() =>
  z.strictObject({
    botId: requiredString('Missing bot ID'),
    sessionId: requiredString('Missing session ID')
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
export type VoiceCallResumeGrantInput = z.infer<typeof VoiceCallResumeGrantParams>
export type VoicePendingActionDecideParams = z.infer<typeof VoicePendingActionDecide>
