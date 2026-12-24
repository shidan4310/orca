import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StructuredAgentSessionCaller } from '../native-chat/agent-session-wire/host/structured-agent-session-host-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { VoiceProviderPromptRespondParams } from '../../shared/rpc-contract/voice/voice-params'
import type {
  VoiceCallRecord,
  VoiceCallServerEvent
} from '../../shared/realtime-voice/voice-call-types'
import type { VoiceProviderPrompt } from '../../shared/realtime-voice/voice-provider-prompt'
import type { VoiceCallStore } from './voice-call-store'
import { respondToCallProviderPrompt } from './voice-provider-prompt-service'
import { VoiceProviderPromptWatcher } from './voice-provider-prompt-watcher'

export type RespondProviderPromptInput = {
  params: VoiceProviderPromptRespondParams
  caller: StructuredAgentSessionCaller
  host?: StructuredAgentSessionHost
}

/** Owns the call-scoped prompt watcher and response path for VoiceCallService. */
export class VoiceProviderPromptBinding {
  private readonly watcher: VoiceProviderPromptWatcher
  private runtime: OrcaRuntimeService | null = null

  constructor(
    private readonly store: VoiceCallStore,
    emit: (callId: string, event: VoiceCallServerEvent) => void,
    getDelegationId: (callId: string) => string | null
  ) {
    this.watcher = new VoiceProviderPromptWatcher({ emit, getDelegationId })
  }

  bindRuntime(runtime: OrcaRuntimeService): void {
    this.runtime = runtime
  }

  startCall(call: VoiceCallRecord): void {
    this.watcher.startCall(call, this.runtime)
  }

  stopCall(callId: string): void {
    this.watcher.stopCall(callId)
  }

  dispose(): void {
    this.watcher.dispose()
  }

  getPrompts(callId: string): VoiceProviderPrompt[] {
    return this.watcher.getPrompts(callId)
  }

  respond(input: RespondProviderPromptInput): Promise<{ ok: true }> {
    return respondToCallProviderPrompt({
      store: this.store,
      watcher: this.watcher,
      runtime: this.runtime,
      ...input
    })
  }
}
