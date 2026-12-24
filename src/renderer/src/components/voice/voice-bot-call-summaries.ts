import { useCallback, useEffect, useRef, useState } from 'react'
import { BOT_WORK_KINDS } from '../../../../shared/bots/bot-change-scope'
import type {
  VoiceBotCallSummaryList,
  VoiceCallSummary
} from '../../../../shared/realtime-voice/voice-call-summary'
import { onBotDocumentVisibilityChange } from '@/components/bots/bot-visibility-listener'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { useVoiceCallState } from './voice-call-client-instance'

const LOCAL_TARGET = { kind: 'local' } as const
const SUMMARY_LIMIT = 5
const RUNNING_REFRESH_MS = 3_000

/** Reads bounded call/delegation summaries for a local bot and revalidates on relevant changes. */
export function useVoiceBotCallSummaries(botId: string | null): VoiceCallSummary[] {
  const [calls, setCalls] = useState<VoiceCallSummary[]>([])
  const requestSeq = useRef(0)
  const lastQueryKey = useRef<string | null>(null)
  const voiceState = useVoiceCallState()
  const callId = voiceState.call?.callId ?? null
  const status = voiceState.status
  const endReason = voiceState.endReason

  const refresh = useCallback(() => {
    if (!botId) {
      requestSeq.current += 1
      setCalls([])
      return
    }
    const seq = ++requestSeq.current
    void callRuntimeRpc<VoiceBotCallSummaryList>(LOCAL_TARGET, 'voice.calls.listForBot', {
      botId,
      limit: SUMMARY_LIMIT
    }).then(
      (result) => {
        if (seq === requestSeq.current) {
          setCalls(result.calls)
        }
      },
      () => {}
    )
  }, [botId])

  useEffect(() => {
    if (!botId) {
      lastQueryKey.current = null
      requestSeq.current += 1
      setCalls([])
      return
    }
    const key = `${botId}\0${callId ?? ''}\0${status}\0${endReason ?? ''}`
    const previous = lastQueryKey.current
    lastQueryKey.current = key
    if (previous === key) {
      return
    }
    if (previous === null || !previous.startsWith(`${botId}\0`)) {
      setCalls([])
    }
    refresh()
  }, [botId, refresh, callId, status, endReason])

  useEffect(() => {
    if (!botId) {
      return
    }
    return onBotsChanged(() => refresh(), 'local', { botId, kinds: BOT_WORK_KINDS })
  }, [botId, refresh])

  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') {
        refresh()
      }
    }
    const stopVisibility = onBotDocumentVisibilityChange(onVisible)
    window.addEventListener('focus', refresh)
    return () => {
      stopVisibility()
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  const running = calls.some(
    (call) => call.endedAt === null || call.delegation?.status === 'running'
  )
  useEffect(() => {
    if (!botId || !running) {
      return
    }
    return installWindowVisibilityInterval({
      run: refresh,
      intervalMs: RUNNING_REFRESH_MS,
      slowWhileUnfocused: true
    })
  }, [botId, refresh, running])

  return calls
}
