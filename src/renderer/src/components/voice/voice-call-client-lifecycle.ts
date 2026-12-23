import type { VoiceCallClientDeps, VoiceCallUiState } from './voice-call-types'

export function startVoiceTicker(
  deps: VoiceCallClientDeps,
  onTick: () => void
): ReturnType<typeof setInterval> {
  const setIntervalFn = deps.setInterval ?? setInterval
  return setIntervalFn(onTick, 1000)
}

export function stopVoiceTicker(
  deps: VoiceCallClientDeps,
  handle: ReturnType<typeof setInterval>
): void {
  const clearIntervalFn = deps.clearInterval ?? clearInterval
  clearIntervalFn(handle)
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
