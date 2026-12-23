import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { Bot } from '../../shared/bot-types'
import type { VoiceDelegationRequest } from '../../shared/realtime-voice/voice-delegation-protocol'
import type { AgentSessionSubscribeEvent } from '../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { rootAssistantProse } from '../../shared/agent-session/requests/structured-agent-session-latest-request'
import { requireStructuredHost, runtimeBotChats } from '../bots/bot-chat-session'
import { watchBotTurnEnds } from '../bots/bot-run-turn-watch'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type {
  VoiceDelegationDriver,
  VoiceDelegationDriverInput,
  VoiceDelegationDriverResult,
  VoiceDelegationHandle
} from './voice-delegation-driver-types'

export function buildVoiceDelegationPrompt(request: VoiceDelegationRequest): string {
  const lines = [request.objective.trim()]
  if (request.context.length > 0) {
    lines.push('', 'Recent voice conversation context:')
    for (const line of request.context) {
      lines.push(`${line.role}: ${line.content}`)
    }
  }
  return lines.join('\n')
}

function findBot(runtime: OrcaRuntimeService, botId: string): Bot {
  runtime.bots.assertEnabled()
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (!bot) {
    throw new Error('bot_not_found')
  }
  return bot
}

function safeToolName(name: unknown): string | null {
  if (typeof name !== 'string') {
    return null
  }
  const trimmed = name.trim()
  if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(trimmed)) {
    return null
  }
  return trimmed
}

function observeProgressItems(
  items: readonly AgentJournalRenderItem[],
  seen: Set<string>,
  onProgress: (text: string) => void
): void {
  for (const item of items) {
    if (seen.has(item.itemId)) {
      continue
    }
    const body = item.body
    if (body.kind === 'message' && body.role === 'assistant') {
      if (body.state === 'running') {
        continue
      }
      const prose = rootAssistantProse(item).trim()
      if (prose) {
        seen.add(item.itemId)
        onProgress(prose)
      } else if (body.state === 'completed') {
        seen.add(item.itemId)
      }
      continue
    }
    if (body.kind === 'tool-call') {
      seen.add(item.itemId)
      const name = safeToolName(body.name)
      onProgress(name ? `Using tool: ${name}` : 'Using a tool.')
    }
  }
}

function observeSubscribeEvent(
  event: AgentSessionSubscribeEvent,
  seen: Set<string>,
  onProgress: (text: string) => void
): void {
  if (event.type === 'snapshot' || event.type === 'reset') {
    for (const item of event.page.items) {
      seen.add(item.itemId)
    }
    return
  }
  if (event.type === 'batch') {
    observeProgressItems(event.batch.items, seen, onProgress)
  }
}

function mapTurnEnd(
  ended: Awaited<ReturnType<ReturnType<typeof watchBotTurnEnds>['next']>>
): VoiceDelegationDriverResult {
  if ('unavailable' in ended) {
    return { status: 'failed', error: `Delegated task unavailable: ${ended.unavailable}.` }
  }
  if (ended.backgroundTimedOut) {
    return { status: 'failed', error: 'Background work timed out.' }
  }
  if (ended.outcome !== 'success') {
    const detail = typeof ended.error === 'string' && ended.error.trim() ? ended.error.trim() : ''
    return { status: 'failed', error: detail || 'The delegated task failed.' }
  }
  const message = ended.message.trim()
  return { status: 'completed', result: message || 'Delegated task completed.' }
}

async function cancelDelegationTurn(
  runtime: OrcaRuntimeService,
  sessionId: string,
  delegationId: string
): Promise<void> {
  try {
    const host = await requireStructuredHost(runtime)
    const expectedRuntimeFence = host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence
    const envelope = {
      sessionId,
      clientOperationId: mintAgentSessionOperationId(Date.now()),
      expectedRuntimeFence,
      payloadFingerprint: structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.cancel',
        sessionId,
        fields: {}
      })
    }
    await host.cancel({ callerKey: `voice-delegation:${delegationId}` }, { envelope })
  } catch {
    // Best-effort cancel; the coordinator already ignores late results.
  }
}

async function startVoiceDelegation(
  input: VoiceDelegationDriverInput
): Promise<VoiceDelegationHandle> {
  const { runtime, call, request, onProgress } = input
  const bot = findBot(runtime, call.botId)
  const host = await requireStructuredHost(runtime)
  const watch = watchBotTurnEnds(host, { waitForBackgroundWork: true })
  const seenItems = new Set<string>()
  let disposed = false
  let cancelled = false
  let unsubscribeProgress: (() => void) | null = null
  const watchedSubscription = host
    .subscribe({
      id: `voice-delegation:${request.delegationId}`,
      sessionId: call.voiceSessionId,
      emit: (event) => {
        if (!disposed) {
          observeSubscribeEvent(event, seenItems, onProgress)
        }
      }
    })
    .then((unsubscribe) => {
      if (disposed) {
        unsubscribe()
      } else {
        unsubscribeProgress = unsubscribe
      }
    })
    .catch(() => undefined)
  const stopObservation = (): void => {
    disposed = true
    watch.dispose()
    unsubscribeProgress?.()
    unsubscribeProgress = null
    void watchedSubscription
  }
  let delivered
  try {
    delivered = await runtimeBotChats(runtime).sendToSession(
      bot.id,
      call.voiceSessionId,
      buildVoiceDelegationPrompt(request)
    )
  } catch (error) {
    stopObservation()
    return {
      result: Promise.resolve({
        status: 'failed',
        error: error instanceof Error ? error.message : 'Could not send the delegated task.'
      }),
      cancel: () => {},
      dispose: () => {}
    }
  }
  const outcome = delivered.outcome
  if (outcome.kind === 'refused') {
    stopObservation()
    return {
      result: Promise.resolve({
        status: 'failed',
        error: 'The bot refused the delegated task.'
      }),
      cancel: () => {},
      dispose: () => {}
    }
  }
  const send = {
    sessionId: delivered.sessionId,
    clientMessageId: outcome.clientMessageId,
    fingerprint: delivered.fingerprint
  }
  const result: Promise<VoiceDelegationDriverResult> = watch
    .next(send)
    .then(
      (ended) => (cancelled ? { status: 'cancelled' as const } : mapTurnEnd(ended)),
      (error: unknown) => {
        if (cancelled) {
          return { status: 'cancelled' as const }
        }
        return {
          status: 'failed' as const,
          error:
            error instanceof Error && error.message ? error.message : 'The delegated task failed.'
        }
      }
    )
    .finally(stopObservation)
  return {
    result,
    cancel: async () => {
      if (cancelled) {
        return
      }
      cancelled = true
      stopObservation()
      await cancelDelegationTurn(runtime, call.voiceSessionId, request.delegationId)
    },
    dispose: () => {
      if (!disposed) {
        stopObservation()
      }
    }
  }
}

export function createVoiceDelegationDriver(): VoiceDelegationDriver {
  return { start: startVoiceDelegation }
}
