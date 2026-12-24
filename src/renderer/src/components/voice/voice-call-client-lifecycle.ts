import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { VoiceCallClientEvent } from '../../../../shared/realtime-voice/voice-call-types'
import { isRecordValue } from './voice-call-client-errors'
import type { VoiceCallClientDeps, VoiceCallUiState, VoiceRtcCall } from './voice-call-types'

export function startVoiceTicker(deps: VoiceCallClientDeps, onTick: () => void): () => void {
  return installWindowVisibilityInterval({
    run: onTick,
    intervalMs: 1000,
    ...(deps.setInterval ? { setIntervalFn: deps.setInterval } : {}),
    ...(deps.clearInterval ? { clearIntervalFn: deps.clearInterval } : {})
  })
}

export function stopVoiceTicker(stop: () => void): void {
  stop()
}

export function elapsedCostPatch(
  state: VoiceCallUiState,
  now: number
): Partial<VoiceCallUiState> | null {
  const startedAt = state.startedAt
  if (startedAt === null) {
    return null
  }
  const elapsedMs = Math.max(0, now - startedAt)
  const cnyPerMinute = state.call?.caps.cnyPerMinute ?? 0
  return { elapsedMs, estimatedCostCny: (elapsedMs / 60_000) * cnyPerMinute }
}

export class VoiceCallTicker {
  private stopFn: (() => void) | null = null

  constructor(
    private readonly deps: VoiceCallClientDeps,
    private readonly getState: () => VoiceCallUiState,
    private readonly setState: (patch: Partial<VoiceCallUiState>) => void
  ) {}

  start(): void {
    this.stop()
    this.stopFn = startVoiceTicker(this.deps, () => {
      const patch = elapsedCostPatch(this.getState(), this.deps.now?.() ?? Date.now())
      if (patch) {
        this.setState(patch)
      }
    })
  }

  stop(): void {
    if (this.stopFn !== null) {
      stopVoiceTicker(this.stopFn)
      this.stopFn = null
    }
  }
}

export function applyVoiceSdkStateChange(input: {
  ending: boolean
  state: 'active' | 'recovering' | 'disconnected' | 'ended'
  reason?: unknown
  rtcSessionId?: string
  callMossSessionId?: string | null
  onActive: () => void
  sendState: (event: VoiceCallClientEvent) => void
  cleanupLocal: () => void
  setState: (patch: Partial<VoiceCallUiState>) => void
}): void {
  if (input.ending) {
    return
  }
  if (input.state === 'active') {
    input.setState({ status: 'active' })
    input.onActive()
    return
  }
  if (input.state === 'recovering' || input.state === 'disconnected') {
    input.setState({ status: 'reconnecting' })
    input.sendState({ kind: 'state', state: input.state })
    return
  }
  const sessionId = input.rtcSessionId ?? input.callMossSessionId ?? undefined
  const reasonCode =
    isRecordValue(input.reason) && typeof input.reason.code === 'string'
      ? input.reason.code
      : undefined
  input.sendState({
    kind: 'state',
    state: 'ended',
    ...(reasonCode ? { reason: reasonCode.slice(0, 256) } : {}),
    ...(sessionId ? { mossSessionId: sessionId } : {})
  })
  input.cleanupLocal()
  input.setState({ status: 'ended', warning: null, endReason: 'provider_error' })
}

export function applyVoiceMicMuted(stream: MediaStream | null | undefined, muted: boolean): void {
  const track = stream?.getAudioTracks()[0]
  if (track) {
    track.enabled = !muted
  }
}

export function applyVoiceOutputMuted(rtc: VoiceRtcCall | null, muted: boolean): void {
  rtc?.setOutputMuted(muted)
}

export function canPerformVoiceHangup(
  state: VoiceCallUiState,
  currentCallId: string | null,
  ending: boolean
): boolean {
  return (
    Boolean(currentCallId) &&
    !ending &&
    state.status !== 'ended' &&
    state.status !== 'idle' &&
    state.status !== 'error'
  )
}
