import {
  isVoiceProviderPrompt,
  type VoiceProviderPrompt,
  type VoiceProviderPromptResponse
} from '../../../../shared/realtime-voice/voice-provider-prompt'
import { voiceErrorCodeOf } from './voice-call-client-errors'
import type { VoiceCallRpc, VoiceCallUiState } from './voice-call-types'

export type VoiceProviderPromptClientHost = {
  getState(): VoiceCallUiState
  setState(patch: Partial<VoiceCallUiState>): void
  currentCallId(): string | null
  rpc: VoiceCallRpc
}

function promptKey(prompt: { itemId: string; revision: number }): string {
  return `${prompt.itemId}:${prompt.revision}`
}

/** Owns active provider approvals/questions and their structured prompt response lifecycle. */
export class VoiceProviderPromptClient {
  constructor(private readonly host: VoiceProviderPromptClientHost) {}

  applyPrompts(raw: unknown): void {
    const prompts: VoiceProviderPrompt[] = Array.isArray(raw)
      ? raw.filter(isVoiceProviderPrompt)
      : isVoiceProviderPrompt(raw)
        ? [raw]
        : []
    const state = this.host.getState()
    const activeKeys = new Set(prompts.map(promptKey))
    const inFlight =
      state.promptInFlight &&
      activeKeys.has(promptKey(state.promptInFlight)) &&
      prompts.some(
        (prompt) =>
          prompt.itemId === state.promptInFlight?.itemId &&
          prompt.revision === state.promptInFlight?.revision &&
          prompt.kind === state.promptInFlight?.kind
      )
        ? state.promptInFlight
        : null
    const error =
      state.promptError &&
      activeKeys.has(promptKey(state.promptError)) &&
      prompts.some((prompt) => prompt.kind === state.promptError?.kind)
        ? state.promptError
        : null
    this.host.setState({
      providerPrompts: prompts,
      promptInFlight: inFlight,
      promptError: error
    })
  }

  reset(): void {
    const state = this.host.getState()
    if (
      state.providerPrompts.length === 0 &&
      state.promptInFlight === null &&
      state.promptError === null
    ) {
      return
    }
    this.host.setState({ providerPrompts: [], promptInFlight: null, promptError: null })
  }

  async respond(prompt: VoiceProviderPrompt, response: VoiceProviderPromptResponse): Promise<void> {
    const state = this.host.getState()
    const callId = this.host.currentCallId()
    if (
      !callId ||
      state.promptInFlight !== null ||
      (state.status !== 'active' && state.status !== 'reconnecting') ||
      !state.providerPrompts.some(
        (entry) =>
          entry.itemId === prompt.itemId &&
          entry.revision === prompt.revision &&
          entry.kind === prompt.kind
      )
    ) {
      return
    }
    const key = promptKey(prompt)
    this.host.setState({
      promptInFlight: {
        itemId: prompt.itemId,
        revision: prompt.revision,
        kind: prompt.kind,
        ...(response.kind === 'approval' ? { optionId: response.optionId } : {})
      },
      promptError: null
    })
    try {
      await this.host.rpc.respondProviderPrompt(callId, {
        itemId: prompt.itemId,
        expectedRevision: prompt.revision,
        ...response
      })
      const current = this.host.getState().promptInFlight
      if (current && promptKey(current) === key && current.kind === prompt.kind) {
        this.host.setState({ promptInFlight: null })
      }
    } catch (error) {
      const current = this.host.getState()
      const inFlight = current.promptInFlight
      if (!inFlight || promptKey(inFlight) !== key || inFlight.kind !== prompt.kind) {
        return
      }
      const stillPending = current.providerPrompts.some(
        (entry) =>
          entry.itemId === prompt.itemId &&
          entry.revision === prompt.revision &&
          entry.kind === prompt.kind
      )
      this.host.setState({
        promptInFlight: null,
        promptError: stillPending
          ? {
              itemId: prompt.itemId,
              revision: prompt.revision,
              kind: prompt.kind,
              code: voiceErrorCodeOf(error)
            }
          : null
      })
    }
  }
}
