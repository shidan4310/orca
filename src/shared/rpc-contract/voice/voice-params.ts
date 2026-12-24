import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { VoiceCallClientEventSchema } from '../../realtime-voice/voice-call-schemas'
import { OptionalString, requiredString } from '../rpc-param-primitives'
import { Identifier } from '../structured-agent-session/structured-agent-session-identifiers'
import {
  AGENT_SESSION_QUESTION_ANSWER_MAX_ATTACHMENTS,
  AGENT_SESSION_QUESTION_ANSWER_MAX_BYTES,
  AGENT_SESSION_RESPONSE_OPTION_ID_MAX_LENGTH
} from '../../agent-session/requests/prompts/agent-session-question-answer'
import { APPROVAL_DECLINE_WORDS_MAX_LENGTH } from '../../agent-session/requests/prompts/agent-session-approval-decline'
import { MAX_PROMPT_BYTES } from '../structured-agent-session/structured-agent-session-message-params'
import { measureUtf8ByteLength } from '../../text/utf8-byte-limits'
import { VOICE_BOT_CALL_SUMMARY_MAX_LIMIT } from '../../realtime-voice/voice-call-summary'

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

export const VoiceCallsListForBot = lazyZodSchema(() =>
  z.strictObject({
    botId: requiredString('Missing bot ID'),
    limit: z.number().int().min(1).max(VOICE_BOT_CALL_SUMMARY_MAX_LIMIT).optional()
  })
)

export const VoicePendingActionDecide = lazyZodSchema(() =>
  z.strictObject({
    actionId: requiredString('Missing pending action ID'),
    decision: z.enum(['approved', 'denied'])
  })
)

const VoiceProviderPromptOptionId = Identifier(
  'Invalid option id',
  AGENT_SESSION_RESPONSE_OPTION_ID_MAX_LENGTH
)

const VoiceProviderPromptQuestionAnswer = lazyZodSchema(() =>
  z
    .object({
      questionId: Identifier('Invalid question id', AGENT_SESSION_RESPONSE_OPTION_ID_MAX_LENGTH),
      optionIds: z.array(VoiceProviderPromptOptionId).max(64, 'Too many selected options'),
      other: z
        .string()
        .max(AGENT_SESSION_QUESTION_ANSWER_MAX_BYTES)
        .refine(
          (value) =>
            !measureUtf8ByteLength(value, {
              stopAfterBytes: AGENT_SESSION_QUESTION_ANSWER_MAX_BYTES
            }).exceededLimit,
          'Answer is too large'
        )
        .optional(),
      attachments: z
        .array(z.string().min(1).max(4096))
        .min(1)
        .max(AGENT_SESSION_QUESTION_ANSWER_MAX_ATTACHMENTS)
        .optional()
    })
    .strict()
)

export const VoiceProviderPromptRespond = lazyZodSchema(() =>
  z
    .discriminatedUnion('kind', [
      z
        .object({
          callId: VoiceCallId,
          kind: z.literal('approval'),
          itemId: Identifier('Invalid item id'),
          expectedRevision: z.number().int().positive(),
          optionId: VoiceProviderPromptOptionId,
          feedback: z.string().max(APPROVAL_DECLINE_WORDS_MAX_LENGTH).optional()
        })
        .strict(),
      z
        .object({
          callId: VoiceCallId,
          kind: z.literal('question'),
          itemId: Identifier('Invalid item id'),
          expectedRevision: z.number().int().positive(),
          optionId: VoiceProviderPromptOptionId.optional(),
          answers: z.array(VoiceProviderPromptQuestionAnswer).min(1).max(4).optional()
        })
        .strict()
    ])
    .superRefine((value, ctx) => {
      if (value.kind !== 'question') {
        return
      }
      if ((value.optionId === undefined) === (value.answers === undefined)) {
        ctx.addIssue({ code: 'custom', message: 'Send exactly one of an option id or answers' })
      }
      if (
        value.answers !== undefined &&
        measureUtf8ByteLength(JSON.stringify(value.answers), { stopAfterBytes: MAX_PROMPT_BYTES })
          .exceededLimit
      ) {
        ctx.addIssue({ code: 'custom', message: 'Answer is too large' })
      }
    })
)

export type VoiceCallStartParams = z.infer<typeof VoiceCallStart>
export type VoiceCallEndParams = z.infer<typeof VoiceCallEnd>
export type VoiceCallEventInput = z.infer<typeof VoiceCallEventParams>
export type VoiceCallResumeGrantInput = z.infer<typeof VoiceCallResumeGrantParams>
export type VoicePendingActionDecideParams = z.infer<typeof VoicePendingActionDecide>
export type VoiceProviderPromptRespondParams = z.infer<typeof VoiceProviderPromptRespond>
export type VoiceCallsListForBotParams = z.infer<typeof VoiceCallsListForBot>
