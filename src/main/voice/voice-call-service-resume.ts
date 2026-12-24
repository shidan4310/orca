import type { VoiceCallResumeGrantResult } from '../../shared/realtime-voice/voice-call-types'
import type { MossGrantBroker } from './moss-grant-broker'
import { MossRealtimeError } from './moss-realtime-port'
import { VoiceCallError } from './voice-call-error'
import type { VoiceCallRuntimeContext } from './voice-call-runtime-state'
import type { VoiceCallStore } from './voice-call-store'
import { resumeGrantErrorData } from './voice-resume-grant-error'

type VoiceCallResumeBroker = Pick<MossGrantBroker, 'createResumeGrant'>

export async function createVoiceCallResumeGrant(
  deps: {
    store: VoiceCallStore
    broker: VoiceCallResumeBroker
    runtime: VoiceCallRuntimeContext
    apiBaseUrl: string
  },
  input: { callId: string; sessionId: string; controlCredential: string }
): Promise<VoiceCallResumeGrantResult> {
  const call = deps.store.getCall(input.callId)
  if (!call) {
    throw new VoiceCallError('voice_call_not_found')
  }
  if (call.endedAt !== null) {
    throw new VoiceCallError('voice_call_not_active')
  }
  if (call.mossSessionId !== null && call.mossSessionId !== input.sessionId) {
    throw new VoiceCallError('voice_session_mismatch')
  }
  if (call.mossSessionId === null) {
    deps.store.setMossSessionId(call.callId, input.sessionId, deps.runtime.now())
  }
  let result
  try {
    result = await deps.broker.createResumeGrant({
      mossSessionId: input.sessionId,
      controlCredential: input.controlCredential
    })
  } catch (error) {
    if (error instanceof MossRealtimeError && error.code === 'moss_api_key_missing') {
      throw new VoiceCallError('voice_key_missing')
    }
    if (error instanceof MossRealtimeError && error.code === 'moss_api_key_unreadable') {
      throw new VoiceCallError('voice_key_unreadable')
    }
    throw new VoiceCallError(
      'voice_resume_grant_failed',
      undefined,
      error instanceof MossRealtimeError ? resumeGrantErrorData(error) : undefined
    )
  }
  if (deps.store.updateCallState(call.callId, 'reconnecting', deps.runtime.now())) {
    const updated = deps.store.getCall(call.callId)
    if (updated) {
      deps.runtime.emit(call.callId, { type: 'call', call: updated })
    }
  }
  return {
    grant: result.grant,
    model: call.model,
    expiresAt: result.expiresAt,
    apiBaseUrl: deps.apiBaseUrl
  }
}
