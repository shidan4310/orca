import { Mic, MicOff, PhoneCall, PhoneOff, Settings, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { formatVoiceElapsed, formatVoiceCny } from './voice-call-format'
import {
  voiceCallCanOpenSettings,
  voiceCallErrorCopy,
  voiceEndReasonLabel
} from './voice-call-copy'
import { useVoiceCallClient, useVoiceCallState } from './voice-call-client-instance'
import { VoicePendingActionCard } from './VoicePendingActionCard'
import { VoiceProviderPromptCard } from './VoiceProviderPromptCard'

export function VoiceCallPanel(): React.JSX.Element | null {
  const t = useTranslate()
  const client = useVoiceCallClient()
  const state = useVoiceCallState()
  if (state.status === 'idle') {
    return null
  }
  const caps = state.call?.caps
  const busy = state.status === 'starting' || state.status === 'connecting'
  const connected =
    state.status === 'active' || state.status === 'reconnecting' || state.status === 'ending'
  const canAct = state.status === 'active' || state.status === 'reconnecting'
  const pendingAction =
    state.pendingAction?.status === 'pending' &&
    state.status !== 'ending' &&
    state.status !== 'ended' &&
    state.status !== 'error'
      ? state.pendingAction
      : null
  const pendingNowMs = state.startedAt !== null ? state.startedAt + state.elapsedMs : 0
  const providerPrompts =
    (state.status === 'active' || state.status === 'reconnecting') &&
    state.providerPrompts.length > 0
      ? state.providerPrompts
      : []
  const statusLabel = (() => {
    switch (state.status) {
      case 'starting':
        return t('components.voice.status.starting', 'Starting…')
      case 'connecting':
        return t('components.voice.status.connecting', 'Connecting…')
      case 'active':
        return t('components.voice.status.active', 'Listening')
      case 'reconnecting':
        return t('components.voice.status.reconnecting', 'Reconnecting…')
      case 'ending':
        return t('components.voice.status.ending', 'Ending…')
      case 'ended':
        return t('components.voice.status.ended', 'Call ended')
      case 'error':
        return t('components.voice.status.error', 'Call unavailable')
    }
  })()

  const openVoiceSettings = (): void => {
    appStoreActions.openSettingsTarget({ pane: 'voice', repoId: null })
    appStoreActions.openSettingsPage()
    if (state.status === 'error') {
      client.reset()
    }
  }

  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-50 w-[min(380px,calc(100vw-2rem))]">
      <section
        role="region"
        aria-label={t('components.voice.panelLabel', 'Voice call')}
        className="pointer-events-auto flex flex-col gap-3 rounded-xl border border-border bg-card p-3.5 text-card-foreground shadow-lg"
      >
        <header className="flex items-start gap-2.5">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <PhoneCall className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold">
              {state.botName ?? t('components.voice.panelTitle', 'Voice call')}
            </h2>
            <p className="text-xs text-muted-foreground" role="status" aria-live="polite">
              {statusLabel}
            </p>
          </div>
          {connected || state.status === 'ended' ? (
            <div className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
              <div>{formatVoiceElapsed(state.elapsedMs)}</div>
              {caps ? (
                <div>
                  {t('components.voice.costMeter', '{{cost}} / CNY {{max}}', {
                    cost: formatVoiceCny(state.estimatedCostCny),
                    max: caps.maxCostCny
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
        </header>

        {state.status === 'error' ? (
          <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs">
            <p className="text-destructive">
              {voiceCallErrorCopy(t, state.errorCode, state.errorMessage)}
            </p>
            {voiceCallCanOpenSettings(state.errorCode) ? (
              <Button variant="outline" size="sm" onClick={openVoiceSettings}>
                <Settings className="size-3.5" />
                {t('components.voice.openSettings', 'Open Voice settings')}
              </Button>
            ) : null}
          </div>
        ) : null}

        {state.warning ? (
          <p
            role="alert"
            className="rounded-lg border border-status-warning-border bg-status-warning-background px-2.5 py-2 text-xs text-status-warning-text"
          >
            {state.warning === 'duration'
              ? t(
                  'components.voice.warnings.duration',
                  '80% of the call length limit reached. The call ends automatically at the limit.'
                )
              : t(
                  'components.voice.warnings.cost',
                  '80% of the cost limit reached. The call ends automatically at the limit.'
                )}
          </p>
        ) : null}

        {state.errorCode && state.status !== 'error' && state.status !== 'ended' ? (
          <p className="text-xs text-destructive">
            {voiceCallErrorCopy(t, state.errorCode, state.errorMessage)}
          </p>
        ) : null}

        {busy || connected ? (
          <div className="space-y-1.5 rounded-lg bg-muted/50 p-2.5 text-xs">
            <p className="min-h-4 text-foreground">
              <span className="mr-1.5 text-muted-foreground">
                {t('components.voice.you', 'You')}
              </span>
              {state.userCaption ||
                (state.status === 'active'
                  ? t('components.voice.listening', 'Listening…')
                  : t('components.voice.waiting', 'Waiting for microphone…'))}
            </p>
            <p className="min-h-4 text-foreground">
              <span className="mr-1.5 text-muted-foreground">
                {t('components.voice.assistant', 'Assistant')}
              </span>
              {state.assistantCaption || t('components.voice.replyHint', 'Reply appears here')}
            </p>
          </div>
        ) : null}

        {state.status === 'ended' ? (
          <p className="text-xs text-muted-foreground">{voiceEndReasonLabel(t, state.endReason)}</p>
        ) : null}

        {providerPrompts.length > 0 ? (
          <VoiceProviderPromptCard
            prompts={providerPrompts}
            inFlight={state.promptInFlight}
            error={state.promptError}
            onRespond={(prompt, response) => {
              void client.respondToProviderPrompt(prompt, response)
            }}
          />
        ) : null}

        {pendingAction ? (
          <VoicePendingActionCard
            action={pendingAction}
            nowMs={pendingNowMs}
            busyDecision={state.pendingDecision}
            errorCode={state.pendingError}
            onDecide={(decision) => void client.decidePendingAction(decision)}
          />
        ) : null}

        <div className="flex items-center gap-2">
          {connected ? (
            <>
              <Button
                variant={state.micMuted ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={state.micMuted}
                aria-label={
                  state.micMuted
                    ? t('components.voice.unmuteMic', 'Unmute microphone')
                    : t('components.voice.muteMic', 'Mute microphone')
                }
                disabled={!canAct}
                onClick={() => client.toggleMicMuted()}
                className="flex-1"
              >
                {state.micMuted ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
                {state.micMuted
                  ? t('components.voice.muted', 'Muted')
                  : t('components.voice.mic', 'Mic')}
              </Button>
              <Button
                variant={state.outputMuted ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={state.outputMuted}
                aria-label={
                  state.outputMuted
                    ? t('components.voice.unmuteOutput', 'Unmute audio')
                    : t('components.voice.muteOutput', 'Mute audio')
                }
                disabled={!canAct}
                onClick={() => client.toggleOutputMuted()}
                className="flex-1"
              >
                {state.outputMuted ? (
                  <VolumeX className="size-3.5" />
                ) : (
                  <Volume2 className="size-3.5" />
                )}
                {state.outputMuted
                  ? t('components.voice.outputMuted', 'Audio off')
                  : t('components.voice.audio', 'Audio')}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={state.status === 'ending'}
                onClick={() => void client.hangup('user_hangup')}
              >
                <PhoneOff className="size-3.5" />
                {t('components.voice.hangup', 'End')}
              </Button>
            </>
          ) : (
            <>
              {state.status === 'ended' || state.status === 'error' ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="flex-1"
                  onClick={() => client.reset()}
                >
                  {t('components.voice.close', 'Close')}
                </Button>
              ) : null}
              {state.status === 'starting' ||
              state.status === 'connecting' ||
              state.status === 'ending' ? (
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={state.status === 'ending'}
                  onClick={() => void client.hangup('user_hangup')}
                >
                  <PhoneOff className="size-3.5" />
                  {t('components.voice.cancel', 'Cancel')}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  )
}
