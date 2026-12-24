import type {
  VoiceCallCap,
  VoiceCallEndReason,
  VoiceCallServerEvent,
  VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import type { VoiceCallStore } from './voice-call-store'

export type CallRuntimeState = {
  warned: Set<VoiceCallCap>
  endReason: VoiceCallEndReason | null
  capTimer: ReturnType<typeof setTimeout> | null
  endTimer: ReturnType<typeof setTimeout> | null
}

export type VoiceCallRuntimeContext = {
  store: VoiceCallStore
  now: () => number
  rendererEndGraceMs: number
  runtimes: Map<string, CallRuntimeState>
  emit: (callId: string, event: VoiceCallServerEvent) => void
  onCallEnded?: (callId: string) => void
  onUserTranscript?: (event: VoiceTranscriptEvent) => void
  setTimeout: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void
}

export function clearAllRuntimeTimers(
  ctx: Pick<VoiceCallRuntimeContext, 'runtimes' | 'clearTimeout'>
): void {
  for (const runtime of ctx.runtimes.values()) {
    clearRuntimeTimers(ctx, runtime)
  }
  ctx.runtimes.clear()
}

export function runtimeFor(ctx: VoiceCallRuntimeContext, callId: string): CallRuntimeState {
  let runtime = ctx.runtimes.get(callId)
  if (!runtime) {
    runtime = { warned: new Set(), endReason: null, capTimer: null, endTimer: null }
    ctx.runtimes.set(callId, runtime)
  }
  return runtime
}

export function clearRuntimeTimers(
  ctx: Pick<VoiceCallRuntimeContext, 'clearTimeout'>,
  runtime: CallRuntimeState
): void {
  if (runtime.capTimer) {
    ctx.clearTimeout(runtime.capTimer)
    runtime.capTimer = null
  }
  if (runtime.endTimer) {
    ctx.clearTimeout(runtime.endTimer)
    runtime.endTimer = null
  }
}
