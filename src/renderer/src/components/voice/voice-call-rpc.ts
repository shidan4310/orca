import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '@/runtime/rpc/subscriptions/runtime-rpc-subscribe'
import type {
  VoiceCallClientEvent,
  VoiceCallEndReason,
  VoiceCallRecord,
  VoiceCallResumeGrantResult,
  VoiceCallServerEvent,
  VoiceCallStartResult
} from '../../../../shared/realtime-voice/voice-call-types'
import type { VoiceProviderPromptResponse } from '../../../../shared/realtime-voice/voice-provider-prompt'
import type { VoiceCallRpc, VoicePendingDecideResult } from './voice-call-types'

const LOCAL_TARGET = { kind: 'local' } as const

/** Renderer calls only the local desktop backend; it never receives the MOSS API key. */
export const voiceCallRpc: VoiceCallRpc = {
  start: (botId: string): Promise<VoiceCallStartResult> =>
    callRuntimeRpc(LOCAL_TARGET, 'voice.call.start', { botId }),

  subscribe: (
    callId: string,
    onEvent: (event: unknown) => void,
    onError: (error: unknown) => void
  ) =>
    subscribeRuntimeRpc(
      LOCAL_TARGET,
      'voice.call.subscribe',
      { callId },
      {
        onEvent: (event) => onEvent(event),
        onError,
        onClose: () => {}
      }
    ).then(async (handle) => handle.unsubscribe),

  sendEvent: async (callId: string, seq: number, event: VoiceCallClientEvent): Promise<void> => {
    await callRuntimeRpc(LOCAL_TARGET, 'voice.call.event', { callId, seq, event })
  },

  end: (
    callId: string,
    reason?: VoiceCallEndReason
  ): Promise<{ ok: true; call: VoiceCallRecord | null }> =>
    callRuntimeRpc(LOCAL_TARGET, 'voice.call.end', {
      callId,
      ...(reason ? { reason } : {})
    }),

  resumeGrant: (
    callId: string,
    sessionId: string,
    controlCredential: string
  ): Promise<VoiceCallResumeGrantResult> =>
    callRuntimeRpc(LOCAL_TARGET, 'voice.call.resumeGrant', {
      callId,
      sessionId,
      controlCredential
    }),

  decidePendingAction: (
    actionId: string,
    decision: 'approved' | 'denied'
  ): Promise<VoicePendingDecideResult> =>
    callRuntimeRpc(LOCAL_TARGET, 'voice.pending.decide', { actionId, decision }),

  respondProviderPrompt: (
    callId: string,
    input: {
      itemId: string
      expectedRevision: number
    } & VoiceProviderPromptResponse
  ): Promise<{ ok: true }> =>
    callRuntimeRpc(LOCAL_TARGET, 'voice.providerPrompt.respond', {
      callId,
      ...input
    })
}

export type { VoiceCallServerEvent }
