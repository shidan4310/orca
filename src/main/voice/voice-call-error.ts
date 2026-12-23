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
  'voice_invalid_event'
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
  voice_invalid_event: 'Invalid voice call event.'
}

export class VoiceCallError extends Error {
  readonly code: VoiceCallErrorCode

  constructor(code: VoiceCallErrorCode, message?: string) {
    super(message ?? MESSAGES[code])
    this.name = 'VoiceCallError'
    this.code = code
  }
}

export function voiceCallErrorMessage(error: unknown): string {
  if (error instanceof VoiceCallError) {
    return error.message
  }
  return 'Voice call request failed.'
}
