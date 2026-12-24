import type { Translate } from '@/i18n/use-translate'
import type { VoiceCallEndReason } from '../../../../shared/realtime-voice/voice-call-types'

const ERROR_COPY: Record<string, { key: string; fallback: string }> = {
  voice_not_macos: {
    key: 'components.voice.errors.notMacos',
    fallback: 'Realtime voice calls are only available on macOS.'
  },
  voice_disabled: {
    key: 'components.voice.errors.disabled',
    fallback: 'Realtime voice calls are turned off for this bot.'
  },
  voice_key_missing: {
    key: 'components.voice.errors.keyMissing',
    fallback: 'Add a MOSS API key in Settings to start a voice call.'
  },
  voice_key_unreadable: {
    key: 'components.voice.errors.keyUnreadable',
    fallback: 'The saved MOSS API key could not be read on this computer.'
  },
  voice_call_active: {
    key: 'components.voice.errors.callActive',
    fallback: 'This bot already has an active voice call.'
  },
  voice_bot_paused: {
    key: 'components.voice.errors.botPaused',
    fallback: 'Resume this bot before starting a voice call.'
  },
  voice_grant_failed: {
    key: 'components.voice.errors.grantFailed',
    fallback: 'Could not get a MOSS voice grant. Check the key and network, then try again.'
  },
  voice_resume_grant_failed: {
    key: 'components.voice.errors.resumeFailed',
    fallback: 'Could not reconnect the MOSS voice session.'
  },
  microphone_denied: {
    key: 'components.voice.errors.microphoneDenied',
    fallback: 'Microphone access is blocked. Grant it in System Settings, then try again.'
  },
  microphone_not_found: {
    key: 'components.voice.errors.microphoneNotFound',
    fallback: 'No microphone was found. Connect one, then try again.'
  },
  voice_backend_error: {
    key: 'components.voice.errors.backend',
    fallback: 'Lost connection to the Orca voice service.'
  },
  hangup_failed: {
    key: 'components.voice.errors.hangupFailed',
    fallback: 'MOSS did not confirm the call closed yet; Orca will finish ending it.'
  },
  voice_event_failed: {
    key: 'components.voice.errors.eventFailed',
    fallback: 'Orca could not record the last voice event.'
  },
  voice_prompt_not_pending: {
    key: 'components.voice.providerPrompt.errors.notPending',
    fallback: 'This prompt is no longer waiting for an answer.'
  },
  voice_prompt_stale: {
    key: 'components.voice.providerPrompt.errors.stale',
    fallback: 'This prompt changed. Review the latest request before answering.'
  },
  voice_prompt_failed: {
    key: 'components.voice.providerPrompt.errors.failed',
    fallback: 'Could not send your answer. Please try again.'
  },
  voice_call_not_active: {
    key: 'components.voice.errors.callNotActive',
    fallback: 'This voice call has already ended.'
  }
}

export function voiceCallErrorCopy(
  t: Translate,
  code: string | null | undefined,
  fallback?: string | null
): string {
  const entry = code ? ERROR_COPY[code] : undefined
  if (entry) {
    return t(entry.key, entry.fallback)
  }
  return (
    fallback ??
    t('components.voice.errors.generic', 'Voice call failed. Check Settings → Voice and try again.')
  )
}

export function voiceCallCanOpenSettings(code: string | null | undefined): boolean {
  return (
    code === 'voice_key_missing' ||
    code === 'voice_key_unreadable' ||
    code === 'voice_disabled' ||
    code === 'voice_not_macos'
  )
}

export function voiceEndReasonLabel(
  t: Translate,
  reason: VoiceCallEndReason | null | undefined
): string {
  if (!reason || reason === 'user_hangup') {
    return t('components.voice.endReasons.userHangup', 'Call ended')
  }
  switch (reason) {
    case 'duration_cap':
      return t('components.voice.endReasons.durationCap', 'Call ended at the length limit')
    case 'cost_cap':
      return t('components.voice.endReasons.costCap', 'Call ended at the cost limit')
    case 'renderer_lost':
      return t('components.voice.endReasons.rendererLost', 'Call ended because Orca closed')
    case 'provider_error':
      return t('components.voice.endReasons.providerError', 'Call ended after a provider error')
    case 'reconnect_window_expired':
      return t(
        'components.voice.endReasons.reconnectExpired',
        'Call ended because reconnecting timed out'
      )
    case 'app_quit':
      return t('components.voice.endReasons.appQuit', 'Call ended because Orca quit')
    case 'bot_paused':
      return t('components.voice.endReasons.botPaused', 'Call ended because the bot was paused')
    case 'bot_deleted':
      return t('components.voice.endReasons.botDeleted', 'Call ended because the bot was deleted')
    case 'orphan_recovered':
      return t('components.voice.endReasons.orphanRecovered', 'Call ended by recovery')
  }
}
