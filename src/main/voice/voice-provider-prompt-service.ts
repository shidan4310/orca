import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionCaller } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { VoiceProviderPromptRespondParams } from '../../shared/rpc-contract/voice/voice-params'
import { VoiceCallError } from './voice-call-error'
import type { VoiceCallStore } from './voice-call-store'
import type { VoiceProviderPromptWatcher } from './voice-provider-prompt-watcher'
import { respondToVoiceProviderPrompt } from './voice-provider-prompt-responder'

export async function respondToCallProviderPrompt(input: {
  store: VoiceCallStore
  watcher: VoiceProviderPromptWatcher | null
  runtime: OrcaRuntimeService | null
  params: VoiceProviderPromptRespondParams
  caller: StructuredAgentSessionCaller
  host?: StructuredAgentSessionHost
}): Promise<{ ok: true }> {
  const call = input.store.getCall(input.params.callId)
  if (!call) {
    throw new VoiceCallError('voice_call_not_found')
  }
  if (
    call.endedAt !== null ||
    call.state === 'ending' ||
    call.state === 'ended' ||
    call.voiceSessionId.startsWith('voice-call:')
  ) {
    throw new VoiceCallError('voice_call_not_active')
  }
  const lookup = input.watcher?.findPrompt(
    call.callId,
    call.voiceSessionId,
    input.params.itemId,
    input.params.expectedRevision,
    input.params.kind
  )
  if (!lookup) {
    throw new VoiceCallError('voice_prompt_not_pending')
  }
  if (!lookup.ok) {
    throw new VoiceCallError(lookup.error)
  }
  let host = input.host
  if (!host) {
    if (!input.runtime) {
      throw new VoiceCallError('voice_prompt_failed')
    }
    try {
      const { requireStructuredHost } = await import('../bots/bot-chat-session')
      host = await requireStructuredHost(input.runtime)
    } catch {
      throw new VoiceCallError('voice_prompt_failed')
    }
  }
  return respondToVoiceProviderPrompt({
    call,
    prompt: lookup.prompt,
    params: input.params,
    host,
    caller: input.caller,
    fence: input.watcher?.getFence(call.callId) ?? null,
    onResolved: () => input.watcher?.removePrompt(call.callId, input.params.itemId),
    onStale: () => input.watcher?.removePrompt(call.callId, input.params.itemId)
  })
}
