import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { VoicePendingAction } from '../../../../shared/realtime-voice/voice-call-types'
import { pendingActionErrorCopy, pendingActionExpiresInSeconds } from './voice-pending-copy'

export type VoicePendingActionCardProps = {
  action: VoicePendingAction
  nowMs: number
  busyDecision?: 'approved' | 'denied' | null
  errorCode?: string | null
  onDecide: (decision: 'approved' | 'denied') => void
}

export function VoicePendingActionCard({
  action,
  nowMs,
  busyDecision = null,
  errorCode = null,
  onDecide
}: VoicePendingActionCardProps): React.JSX.Element {
  const t = useTranslate()
  const isVoice = action.requiredSource === 'voice'
  const busy = busyDecision !== null
  const remaining = pendingActionExpiresInSeconds(action.expiresAt, nowMs)
  const riskLabel =
    action.risk === 'destructive'
      ? t('components.voice.pending.riskDestructive', 'Destructive')
      : action.risk === 'mutate'
        ? t('components.voice.pending.riskMutate', 'Needs confirmation')
        : t('components.voice.pending.riskRead', 'Read-only')
  const tierLabel = isVoice
    ? t('components.voice.pending.tierVoice', 'Voice confirmation')
    : t('components.voice.pending.tierUi', 'Screen confirmation')
  return (
    <section
      aria-label={t('components.voice.pending.cardLabel', 'Pending action confirmation')}
      aria-busy={busy}
      className={
        isVoice
          ? 'space-y-2 rounded-lg border border-border bg-muted/50 p-2.5 text-xs'
          : 'space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs'
      }
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 flex-1 break-words font-medium text-foreground">{action.summary}</p>
        <span className="shrink-0 rounded-full border border-border bg-background/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {tierLabel}
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">{riskLabel}</p>
      {isVoice ? (
        <p className="text-xs text-foreground">
          {t(
            'components.voice.pending.voiceHint',
            'Waiting for voice confirmation (等待语音确认：请说 确认 / 取消).'
          )}
        </p>
      ) : (
        <>
          <p className="text-xs text-foreground">
            {t(
              'components.voice.pending.uiHint',
              'Voice alone cannot approve this. Use the screen buttons: “确认执行” or “取消”.'
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => onDecide('approved')}
            >
              {busyDecision === 'approved' ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t('components.voice.pending.confirm', 'Confirm (确认执行)')}
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onDecide('denied')}>
              {busyDecision === 'denied' ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t('components.voice.pending.cancel', 'Cancel (取消)')}
            </Button>
          </div>
        </>
      )}
      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          {remaining > 0
            ? t('components.voice.pending.expiresIn', 'Expires in {{seconds}}s', {
                seconds: remaining
              })
            : t('components.voice.pending.expired', 'Expired')}
        </span>
      </div>
      {errorCode ? (
        <p role="alert" className="text-xs text-destructive">
          {pendingActionErrorCopy(t, errorCode)}
        </p>
      ) : null}
    </section>
  )
}
