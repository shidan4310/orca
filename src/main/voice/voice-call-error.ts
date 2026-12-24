import type { VoiceResumeGrantErrorData } from '../../shared/realtime-voice/voice-call-types'

export const VOICE_CALL_ERROR_CODES = [
  'voice_not_macos',
  'voice_disabled',
  'voice_key_missing',
  'voice_key_unreadable',
  'voice_call_active',
  'voice_call_not_found',
  'voice_call_not_active',
  'bot_not_found',
  'voice_bot_paused',
  'voice_grant_failed',
  'voice_resume_grant_failed',
  'voice_session_mismatch',
  'voice_session_failed',
  'voice_thread_not_found',
  'voice_invalid_event',
  'voice_action_pending',
  'voice_action_denied',
  'voice_action_expired',
  'voice_action_external_denied',
  'voice_action_wrong_source',
  'voice_action_not_found',
  'voice_action_not_pending',
  'voice_prompt_not_pending',
  'voice_prompt_stale',
  'voice_prompt_failed',
  'voice_start_cancelled'
] as const

export type VoiceCallErrorCode = (typeof VOICE_CALL_ERROR_CODES)[number]

const MESSAGES: Record<VoiceCallErrorCode, string> = {
  voice_not_macos: 'Realtime voice calls are only available on macOS.',
  voice_disabled: 'Realtime voice calls are turned off for this bot.',
  voice_key_missing: 'Add a MOSS API key in Settings to start a voice call.',
  voice_key_unreadable: 'The saved MOSS API key could not be read on this computer.',
  voice_call_active: 'This bot already has an active voice call.',
  voice_call_not_found: 'Voice call not found.',
  voice_call_not_active: 'This voice call has already ended.',
  bot_not_found: 'Bot not found.',
  voice_bot_paused: 'Resume this bot before starting a voice call.',
  voice_grant_failed:
    'Could not get a MOSS voice grant. Check the key and network, then try again.',
  voice_resume_grant_failed: 'Could not reconnect the MOSS voice session.',
  voice_session_mismatch: 'Voice session does not match the active call.',
  voice_session_failed: 'Could not start a voice thread for this call.',
  voice_thread_not_found: 'Voice thread not found.',
  voice_invalid_event: 'Invalid voice call event.',
  voice_action_pending: 'Another voice action is waiting for confirmation.',
  voice_action_denied: 'The voice action was canceled.',
  voice_action_expired: 'The voice action expired before it was confirmed.',
  voice_action_external_denied: 'Voice calls cannot send external messages in this version.',
  voice_action_wrong_source: 'This voice action needs a different confirmation.',
  voice_action_not_found: 'Pending voice action not found.',
  voice_action_not_pending: 'Pending voice action is no longer waiting.',
  voice_prompt_not_pending: 'This prompt is no longer waiting for an answer.',
  voice_prompt_stale: 'This prompt changed. Review the latest request before answering.',
  voice_prompt_failed: 'Could not send your answer. Please try again.',
  voice_start_cancelled: 'Voice call start was canceled.'
}

export class VoiceCallError extends Error {
  readonly code: VoiceCallErrorCode
  readonly data?: VoiceResumeGrantErrorData

  constructor(code: VoiceCallErrorCode, message?: string, data?: VoiceResumeGrantErrorData) {
    super(message ?? MESSAGES[code])
    this.name = 'VoiceCallError'
    this.code = code
    if (data !== undefined) {
      this.data = data
    }
  }
}

export function voiceCallErrorMessage(error: unknown): string {
  if (error instanceof VoiceCallError) {
    return error.message
  }
  return 'Voice call request failed.'
}
