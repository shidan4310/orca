import type { Bot } from '../../shared/bot-types'
import type { RealtimeVoiceSettings } from '../../shared/realtime-voice/voice-settings'
import type { VoiceCallStartResult } from '../../shared/realtime-voice/voice-call-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { startBotSession } from '../bots/bot-chat-session'
import { VoiceCallError } from './voice-call-error'
import type { VoiceCallService } from './voice-call-service'
import { watchVoiceCallOwner } from './voice-call-owner-watch'

let ownerWatchSeq = 0

async function discardVoiceSession(runtime: OrcaRuntimeService, sessionId: string): Promise<void> {
  try {
    const { deleteOrcaChat } = await import('../native-chat/chat-deletion/orca-chat-delete')
    await deleteOrcaChat(runtime, sessionId, { preserveVoiceCalls: true })
  } catch {
    // Orphan-session cleanup is best effort; the call lock is already released.
  }
}

/** Start a desktop voice call tied to the requesting renderer connection and its abort signal. */
export async function startRpcVoiceCall(input: {
  service: VoiceCallService
  runtime: OrcaRuntimeService
  bot: Bot
  settings: RealtimeVoiceSettings | undefined
  title: string
  connectionId?: string
  signal?: AbortSignal
}): Promise<VoiceCallStartResult> {
  const { service, runtime, bot } = input
  const ownerWatch = watchVoiceCallOwner({
    runtime,
    ...(input.connectionId ? { connectionId: input.connectionId } : {}),
    ...(input.signal ? { externalSignal: input.signal } : {}),
    cleanupId: `voice-call-owner-${++ownerWatchSeq}`,
    onOwnerLost: (callId) => {
      service.endCallForOwnerLoss(callId)
    }
  })
  let endedUnsubscribe: (() => void) | null = null
  try {
    const result = await service.startCall({
      bot,
      settings: input.settings,
      createVoiceSession: () =>
        startBotSession(runtime, bot, {
          background: true,
          userConversationName: input.title
        }),
      discardVoiceSession: (sessionId) => discardVoiceSession(runtime, sessionId),
      signal: ownerWatch.signal
    })
    ownerWatch.markStarted(result.call.callId)
    if (ownerWatch.isCancelled()) {
      throw new VoiceCallError('voice_start_cancelled')
    }
    const endedCall =
      typeof service.getCall === 'function' ? service.getCall(result.call.callId) : null
    if (endedCall !== null && endedCall.endedAt !== null) {
      ownerWatch.release()
      return result
    }
    if (typeof service.subscribe === 'function') {
      endedUnsubscribe = service.subscribe(result.call.callId, (event) => {
        if (event.type === 'ended') {
          endedUnsubscribe?.()
          endedUnsubscribe = null
          ownerWatch.release()
        }
      })
    }
    return result
  } catch (error) {
    endedUnsubscribe?.()
    ownerWatch.release()
    throw error
  }
}
