import { useEffect, useState } from 'react'
import { PhoneCall } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  VoiceCallRecord,
  VoiceThreadHistory,
  VoiceTranscriptEvent
} from '../../../../shared/realtime-voice/voice-call-types'
import { formatVoiceCny, formatVoiceElapsed } from './voice-call-format'

const LOCAL_TARGET = { kind: 'local' } as const

export function useVoiceThreadHistory(
  botId: string | null | undefined,
  sessionId: string
): VoiceThreadHistory | null {
  const [history, setHistory] = useState<VoiceThreadHistory | null>(null)
  useEffect(() => {
    setHistory((current) => (current?.voiceSessionId === sessionId ? current : null))
    if (!botId) {
      return
    }
    let active = true
    void callRuntimeRpc<VoiceThreadHistory>(LOCAL_TARGET, 'voice.thread.get', {
      botId,
      sessionId
    }).then(
      (next) => {
        if (active) {
          setHistory(next)
        }
      },
      () => {
        if (active) {
          setHistory((current) => (current?.voiceSessionId === sessionId ? current : null))
        }
      }
    )
    return () => {
      active = false
    }
  }, [botId, sessionId])
  return history?.voiceSessionId === sessionId ? history : null
}

function formatCallTime(at: number, locale: string): string {
  return new Date(at).toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function speakerLabel(
  t: ReturnType<typeof useTranslate>,
  speaker: VoiceTranscriptEvent['speaker']
): string {
  switch (speaker) {
    case 'user':
      return t('components.voice.thread.speakerUser', 'You')
    case 'assistant':
      return t('components.voice.thread.speakerAssistant', 'Assistant')
    case 'system':
      return t('components.voice.thread.speakerSystem', 'System')
    case 'tool':
      return t('components.voice.thread.speakerTool', 'Tool')
    case 'delegation':
      return t('components.voice.thread.speakerDelegation', 'Delegation')
  }
}

function stateLabel(t: ReturnType<typeof useTranslate>, call: VoiceCallRecord): string {
  if (call.endedAt === null) {
    return t('components.voice.thread.stateActive', 'Live now')
  }
  return t('components.voice.thread.stateEnded', 'Ended')
}

export function VoiceThreadView({ history }: { history: VoiceThreadHistory }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const hasTranscript = history.calls.some((entry) => entry.transcript.length > 0)
  return (
    <div className="flex h-full min-h-0 flex-col scrollbar-sleek overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
        <header className="flex items-start gap-3 border-b border-border pb-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <PhoneCall className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold">
              {t('components.voice.thread.title', 'Voice call')}
            </h1>
            <p className="text-xs text-muted-foreground">
              {history.calls.length === 1
                ? t('components.voice.thread.callCountOne', '1 call in this thread')
                : t('components.voice.thread.callCount', '{{count}} calls in this thread', {
                    count: history.calls.length
                  })}
            </p>
          </div>
        </header>

        {!hasTranscript ? (
          <p className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
            {t(
              'components.voice.thread.empty',
              'No transcript was recorded for this voice call yet.'
            )}
          </p>
        ) : null}

        {history.calls.map(({ call, transcript }) => (
          <section
            key={call.callId}
            aria-label={t('components.voice.thread.callSection', 'Voice call {{time}}', {
              time: formatCallTime(call.startedAt, locale)
            })}
            className="rounded-xl border border-border bg-card p-3.5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2.5">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold">{formatCallTime(call.startedAt, locale)}</h2>
                <p className="text-xs text-muted-foreground">
                  {call.model} · {stateLabel(t, call)}
                </p>
              </div>
              <div className="text-right text-xs tabular-nums text-muted-foreground">
                <div>{formatVoiceElapsed(call.durationMs)}</div>
                <div>
                  {t('components.voice.thread.cost', '≈ CNY {{cost}}', {
                    cost: formatVoiceCny(call.estimatedCostCny)
                  })}
                </div>
              </div>
            </div>
            {transcript.length > 0 ? (
              <ol className="mt-3 flex flex-col gap-2.5">
                {transcript.map((event) => (
                  <li key={`${call.callId}-${event.seq}`} className="text-sm leading-5">
                    <span className="mr-2 text-xs font-medium text-muted-foreground">
                      {speakerLabel(t, event.speaker)}
                    </span>
                    <span className="whitespace-pre-wrap break-words">{event.text}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">
                {t('components.voice.thread.callEmpty', 'No captions were captured for this call.')}
              </p>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
