import { randomUUID } from 'node:crypto'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionCaller } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { VoiceProviderPromptRespondParams } from '../../shared/rpc-contract/voice/voice-params'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { VoiceCallRecord } from '../../shared/realtime-voice/voice-call-types'
import type { VoiceProviderPrompt } from '../../shared/realtime-voice/voice-provider-prompt'
import { VoiceCallError } from './voice-call-error'

type PromptHost = Pick<StructuredAgentSessionHost, 'respondToPrompt'> & {
  history?: StructuredAgentSessionHost['history']
}

async function resolveFence(
  host: PromptHost,
  sessionId: string,
  knownFence: number | null
): Promise<number> {
  if (knownFence !== null && Number.isInteger(knownFence) && knownFence > 0) {
    return knownFence
  }
  if (typeof host.history !== 'function') {
    throw new VoiceCallError('voice_prompt_failed')
  }
  try {
    const history = await host.history({ sessionId, direction: 'tail', limit: 1 })
    const fence = history.ok ? history.page.fence : (history.fence ?? history.page.fence)
    if (typeof fence === 'number' && Number.isInteger(fence) && fence > 0) {
      return fence
    }
  } catch {
    // Fall through to the safe failure.
  }
  throw new VoiceCallError('voice_prompt_failed')
}

function promptFields(params: VoiceProviderPromptRespondParams): Record<string, unknown> {
  if (params.kind === 'approval') {
    return {
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      optionId: params.optionId,
      ...(params.feedback !== undefined ? { feedback: params.feedback } : {})
    }
  }
  return {
    itemId: params.itemId,
    expectedRevision: params.expectedRevision,
    ...(params.answers !== undefined ? { answers: params.answers } : { optionId: params.optionId })
  }
}

/**
 * Reuses the native structured prompt response path with a host-owned envelope.
 * Safe refusals become typed VoiceCallErrors without exposing provider text or arguments.
 */
export async function respondToVoiceProviderPrompt(input: {
  call: VoiceCallRecord
  prompt: VoiceProviderPrompt
  params: VoiceProviderPromptRespondParams
  host: PromptHost
  caller: StructuredAgentSessionCaller
  fence: number | null
  onResolved: () => void
  onStale: () => void
}): Promise<{ ok: true }> {
  const { call, prompt, params, host } = input
  if (prompt.kind !== params.kind) {
    throw new VoiceCallError('voice_prompt_stale')
  }
  const fence = await resolveFence(host, call.voiceSessionId, input.fence)
  const fields = promptFields(params)
  const method = `agentSession.respondTo:${params.kind}`
  const envelope = {
    sessionId: call.voiceSessionId,
    clientOperationId: randomUUID(),
    expectedRuntimeFence: fence,
    payloadFingerprint: structuredAgentSessionPayloadFingerprint({
      method,
      sessionId: call.voiceSessionId,
      fields
    })
  }
  let result
  try {
    result = await host.respondToPrompt(input.caller, {
      envelope,
      kind: params.kind,
      itemId: params.itemId,
      expectedRevision: params.expectedRevision,
      ...(params.optionId !== undefined ? { optionId: params.optionId } : {}),
      ...(params.kind === 'question' && params.answers !== undefined
        ? { answers: params.answers }
        : {}),
      ...(params.kind === 'approval' && params.feedback !== undefined
        ? { feedback: params.feedback }
        : {})
    })
  } catch {
    throw new VoiceCallError('voice_prompt_failed')
  }
  if (result.ok) {
    input.onResolved()
    return { ok: true }
  }
  if (result.refusal.code === 'agent_session_already_resolved') {
    input.onStale()
    throw new VoiceCallError('voice_prompt_not_pending')
  }
  if (result.refusal.code === 'agent_session_item_revision_stale') {
    input.onStale()
    throw new VoiceCallError('voice_prompt_stale')
  }
  throw new VoiceCallError('voice_prompt_failed')
}
