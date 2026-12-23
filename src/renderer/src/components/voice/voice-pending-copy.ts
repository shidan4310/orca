import type { Translate } from '@/i18n/use-translate'

export function pendingActionErrorCopy(t: Translate, code: string | null | undefined): string {
  switch (code ?? '') {
    case 'voice_action_expired':
      return t(
        'components.voice.pending.errors.expired',
        'This confirmation expired. The action was not run.'
      )
    case 'voice_action_denied':
      return t('components.voice.pending.errors.denied', 'The action was canceled.')
    case 'voice_action_wrong_source':
      return t(
        'components.voice.pending.errors.wrongSource',
        'This action cannot be confirmed this way.'
      )
    case 'voice_action_not_pending':
    case 'voice_action_not_found':
      return t(
        'components.voice.pending.errors.notPending',
        'This confirmation is no longer waiting.'
      )
    case 'voice_action_pending':
      return t('components.voice.pending.errors.busy', 'Another confirmation is already waiting.')
    default:
      return t(
        'components.voice.pending.errors.generic',
        'Could not send the confirmation. Try again.'
      )
  }
}

export function pendingActionExpiresInSeconds(expiresAt: number, nowMs: number): number {
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 1000))
}
