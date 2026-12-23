import { VOICE_CALL_CAP_WARNING_RATIO } from './voice-call-types'
import type { VoiceCallCap, VoiceCallCapEvaluation, VoiceCallCapSnapshot } from './voice-call-types'

export function estimateVoiceCallCostCny(elapsedMs: number, caps: VoiceCallCapSnapshot): number {
  const minutes = Math.max(0, elapsedMs) / 60_000
  return Math.max(0, minutes * caps.cnyPerMinute)
}

export function evaluateVoiceCallCaps(input: {
  elapsedMs: number
  estimatedCostCny: number
  caps: VoiceCallCapSnapshot
  warningRatio?: number
}): VoiceCallCapEvaluation {
  const elapsedMs = Math.max(0, input.elapsedMs)
  const estimatedCostCny = Math.max(0, input.estimatedCostCny)
  const warningRatio = input.warningRatio ?? VOICE_CALL_CAP_WARNING_RATIO
  const durationLimitMs = input.caps.maxDurationMinutes * 60_000
  let reachedCap: VoiceCallCap | null = null
  if (elapsedMs >= durationLimitMs) {
    reachedCap = 'duration'
  } else if (estimatedCostCny >= input.caps.maxCostCny) {
    reachedCap = 'cost'
  }
  const warnings: VoiceCallCap[] = []
  if (!reachedCap) {
    if (elapsedMs >= durationLimitMs * warningRatio) {
      warnings.push('duration')
    }
    if (estimatedCostCny >= input.caps.maxCostCny * warningRatio) {
      warnings.push('cost')
    }
  }
  let status: VoiceCallCapEvaluation['status'] = 'ok'
  if (reachedCap) {
    status = 'cap_reached'
  } else if (warnings.length > 0) {
    status = 'warning'
  }
  return {
    status,
    reachedCap,
    warnings,
    elapsedMs,
    estimatedCostCny
  }
}
