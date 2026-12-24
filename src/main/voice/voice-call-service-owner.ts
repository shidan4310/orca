import type {
  VoiceCallEndReason,
  VoiceCallRecord
} from '../../shared/realtime-voice/voice-call-types'
import { finalizeCall } from './voice-call-lifecycle'
import type { VoiceCallRuntimeContext } from './voice-call-runtime-state'
import type { VoiceCallStore } from './voice-call-store'

type OwnerLifecycleDeps = {
  store: VoiceCallStore
  runtime: VoiceCallRuntimeContext
}

/** Finalize a call immediately when its owning desktop renderer is lost (no grace reply can arrive). */
export function endVoiceCallForOwnerLoss(
  deps: OwnerLifecycleDeps,
  callId: string
): VoiceCallRecord | null {
  const call = deps.store.getCall(callId)
  if (!call) {
    return null
  }
  if (call.endedAt !== null) {
    return call
  }
  const runtime = deps.runtime.runtimes.get(callId)
  return finalizeCall(deps.runtime, callId, runtime?.endReason ?? 'renderer_lost')
}

/** Finalize every open call on app/host shutdown and release its runtime resources. */
export function shutdownVoiceCalls(
  deps: OwnerLifecycleDeps,
  reason: VoiceCallEndReason = 'app_quit'
): VoiceCallRecord[] {
  const ended: VoiceCallRecord[] = []
  for (const call of deps.store.listActiveCalls()) {
    const runtime = deps.runtime.runtimes.get(call.callId)
    const result = finalizeCall(deps.runtime, call.callId, runtime?.endReason ?? reason)
    if (result) {
      ended.push(result)
    }
  }
  return ended
}
