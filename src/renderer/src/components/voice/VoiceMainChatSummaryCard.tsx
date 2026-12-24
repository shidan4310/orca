import { useState } from 'react'
import { ChevronDown, ChevronRight, PhoneCall } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { openBotSession } from '@/components/bots/bot-session-open'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { VoiceCallSummary } from '../../../../shared/realtime-voice/voice-call-summary'
import { formatVoiceElapsed } from './voice-call-format'
import { useVoiceBotCallSummaries } from './voice-bot-call-summaries'

function callTime(at: number, locale: string): string {
  return uiDateTimeFormat(
    { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    locale
  ).format(at)
}

function callState(
  t: ReturnType<typeof useTranslate>,
  call: VoiceCallSummary
): { label: string; tone: 'live' | 'done' } {
  if (call.endedAt === null) {
    return {
      label:
        call.state === 'ending'
          ? t('components.voice.summary.ending', 'Ending')
          : t('components.voice.summary.ongoing', 'Ongoing'),
      tone: 'live'
    }
  }
  if (call.delegation?.status === 'running') {
    return {
      label: t('components.voice.summary.backgroundContinuing', 'Background work continuing'),
      tone: 'live'
    }
  }
  return { label: t('components.voice.summary.ended', 'Ended'), tone: 'done' }
}

function delegationState(
  t: ReturnType<typeof useTranslate>,
  call: VoiceCallSummary
): string | null {
  const delegation = call.delegation
  if (!delegation) {
    return null
  }
  if (delegation.status === 'running') {
    return call.endedAt === null
      ? t('components.voice.summary.delegationRunning', 'Delegated task running')
      : t(
          'components.voice.summary.delegationContinuing',
          'Delegated task continuing in background'
        )
  }
  if (delegation.status === 'completed') {
    return t('components.voice.summary.delegationCompleted', 'Delegated task completed')
  }
  if (delegation.status === 'failed') {
    return t('components.voice.summary.delegationFailed', 'Delegated task failed')
  }
  return t('components.voice.summary.delegationCancelled', 'Delegated task cancelled')
}

function VoiceCallSummaryRow({
  bot,
  call,
  primary
}: {
  bot: Bot
  call: VoiceCallSummary
  primary: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const state = callState(t, call)
  const delegation = call.delegation
  const delegationLabel = delegationState(t, call)
  const update = delegation?.latestUpdate || ''
  const open = (): void => openBotSession(bot, call.voiceSessionId)
  return (
    <article
      aria-label={t('components.voice.summary.callLabel', 'Voice call {{time}}', {
        time: callTime(call.startedAt, locale)
      })}
      className={cn(
        'rounded-lg border border-border/80 px-2.5 py-2',
        primary ? 'bg-muted/25' : 'bg-background/40'
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-xs font-medium text-foreground">
              {t('components.voice.summary.callAt', 'Voice call · {{time}}', {
                time: callTime(call.startedAt, locale)
              })}
            </span>
            <span
              className={cn(
                'inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-[10px] leading-none',
                state.tone === 'live'
                  ? 'bg-accent text-accent-foreground'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              {state.label}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
            {t('components.voice.summary.duration', 'Duration {{duration}}', {
              duration: formatVoiceElapsed(call.durationMs)
            })}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={open}
          aria-label={t('components.voice.summary.openAria', 'View voice call thread')}
        >
          {t('components.voice.summary.open', 'View voice call')}
          <ChevronRight className="size-3" />
        </Button>
      </div>
      {delegation ? (
        <div className="mt-2 rounded-md border border-border/60 bg-background/70 px-2 py-1.5">
          <p className="line-clamp-2 text-[11px] leading-4 text-foreground">
            {delegation.objective}
          </p>
          {update && update !== delegation.objective ? (
            <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
              {update}
            </p>
          ) : null}
          {delegationLabel ? (
            <p className="mt-1 text-[10px] leading-3 text-muted-foreground">{delegationLabel}</p>
          ) : null}
        </div>
      ) : call.latestTranscript ? (
        <p className="mt-2 line-clamp-2 text-[11px] leading-4 text-muted-foreground">
          {call.latestTranscript}
        </p>
      ) : null}
    </article>
  )
}

/** Compact main-chat-only summary of this bot's recent voice calls and delegated work. */
export function VoiceMainChatSummaryCard({
  bot,
  sessionId
}: {
  bot: Bot | null
  sessionId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const eligible =
    bot !== null && bot.hostId === LOCAL_EXECUTION_HOST_ID && bot.chatSessionId === sessionId
  const calls = useVoiceBotCallSummaries(eligible ? bot.id : null)
  const [showOlder, setShowOlder] = useState(false)
  if (!eligible || calls.length === 0) {
    return null
  }
  const latest = calls[0]!
  const older = calls.slice(1, 5)
  const olderShown = showOlder ? older : []
  return (
    <section
      aria-label={t('components.voice.summary.label', 'Voice call activity')}
      className="mx-3 mt-2 shrink-0 rounded-xl border border-border bg-card p-2.5 text-card-foreground shadow-xs"
    >
      <header className="flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <PhoneCall className="size-3.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-xs font-semibold">
            {t('components.voice.summary.title', 'Voice calls')}
          </h2>
          {calls.length > 1 ? (
            <p className="text-[11px] text-muted-foreground">
              {t('components.voice.summary.count', '{{count}} recent calls', {
                count: calls.length
              })}
            </p>
          ) : null}
        </div>
      </header>
      <div className="mt-2 flex flex-col gap-1.5">
        <VoiceCallSummaryRow bot={bot} call={latest} primary />
        {olderShown.map((call) => (
          <VoiceCallSummaryRow key={call.callId} bot={bot} call={call} primary={false} />
        ))}
        {older.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="self-start"
            aria-expanded={showOlder}
            onClick={() => setShowOlder((shown) => !shown)}
          >
            <ChevronDown className={cn('size-3 transition-transform', showOlder && 'rotate-180')} />
            {showOlder
              ? t('components.voice.summary.hideOlder', 'Hide earlier calls')
              : t('components.voice.summary.showOlder', 'Show {{count}} earlier calls', {
                  count: older.length
                })}
          </Button>
        ) : null}
      </div>
    </section>
  )
}

/** Mounts the summary hook only on an eligible local bot's main chat. */
export function VoiceMainChatSummarySlot({
  bot,
  sessionId
}: {
  bot: Bot | null
  sessionId: string
}): React.JSX.Element | null {
  if (!bot || bot.hostId !== LOCAL_EXECUTION_HOST_ID || bot.chatSessionId !== sessionId) {
    return null
  }
  return <VoiceMainChatSummaryCard bot={bot} sessionId={sessionId} />
}
