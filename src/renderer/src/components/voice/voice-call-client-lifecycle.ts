import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { VoiceCallClientDeps, VoiceCallUiState } from './voice-call-types'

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
