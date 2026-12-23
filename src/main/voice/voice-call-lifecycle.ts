import {
  evaluateVoiceCallCaps,
  estimateVoiceCallCostCny,
  type VoiceCallEndReason,
  type VoiceCallReceipt,
  type VoiceCallRecord
} from '../../shared/realtime-voice/voice-call-types'
import {
  runtimeFor,
  clearRuntimeTimers,
  type VoiceCallRuntimeContext
} from './voice-call-runtime-state'

export function scheduleCapCheck(ctx: VoiceCallRuntimeContext, callId: string): void {
  const runtime = ctx.runtimes.get(callId)
  const call = ctx.store.getCall(callId)
  if (!runtime || !call || call.endedAt !== null || runtime.endReason) {
    return
  }
  if (runtime.capTimer) {
    ctx.clearTimeout(runtime.capTimer)
    runtime.capTimer = null
  }
  const elapsed = Math.max(0, ctx.now() - call.startedAt)
  const durationMs = call.caps.maxDurationMinutes * 60_000
  const costWarnMs = (call.caps.maxCostCny * 0.8 * 60_000) / call.caps.cnyPerMinute
  const costCapMs = (call.caps.maxCostCny * 60_000) / call.caps.cnyPerMinute
  const candidates = [
    { cap: 'duration' as const, at: durationMs * 0.8, warning: true },
    { cap: 'duration' as const, at: durationMs, warning: false },
    { cap: 'cost' as const, at: costWarnMs, warning: true },
    { cap: 'cost' as const, at: costCapMs, warning: false }
  ].filter((entry) => entry.at > elapsed + 1 && !(entry.warning && runtime.warned.has(entry.cap)))
  if (candidates.length === 0) {
    return
  }
  const nextDelay = Math.min(...candidates.map((entry) => entry.at - elapsed))
  runtime.capTimer = ctx.setTimeout(
    () => checkCapThresholds(ctx, callId),
    Math.max(1, Math.ceil(nextDelay))
  )
}

export function checkCapThresholds(ctx: VoiceCallRuntimeContext, callId: string): void {
  const runtime = ctx.runtimes.get(callId)
  const call = ctx.store.getCall(callId)
  if (!runtime || !call || call.endedAt !== null) {
    return
  }
  runtime.capTimer = null
  const now = ctx.now()
  const elapsedMs = Math.max(call.durationMs, now - call.startedAt)
  const estimatedCostCny = Math.max(
    call.estimatedCostCny,
    estimateVoiceCallCostCny(elapsedMs, call.caps)
  )
  if (elapsedMs !== call.durationMs || estimatedCostCny !== call.estimatedCostCny) {
    ctx.store.updateCallProgress(callId, {
      durationMs: elapsedMs,
      estimatedCostCny,
      updatedAt: now
    })
  }
  const evaluation = evaluateVoiceCallCaps({ elapsedMs, estimatedCostCny, caps: call.caps })
  if (evaluation.status === 'cap_reached' && evaluation.reachedCap) {
    requestCallEnd(ctx, callId, evaluation.reachedCap === 'duration' ? 'duration_cap' : 'cost_cap')
    return
  }
  if (evaluation.status === 'warning') {
    const updated = ctx.store.getCall(callId) ?? call
    for (const cap of evaluation.warnings) {
      if (runtime.warned.has(cap)) {
        continue
      }
      runtime.warned.add(cap)
      ctx.emit(callId, {
        type: 'cap_warning',
        callId,
        cap,
        call: updated,
        elapsedMs,
        estimatedCostCny
      })
    }
  }
  scheduleCapCheck(ctx, callId)
}

export function requestCallEnd(
  ctx: VoiceCallRuntimeContext,
  callId: string,
  reason: VoiceCallEndReason
): void {
  const call = ctx.store.getCall(callId)
  if (!call || call.endedAt !== null) {
    return
  }
  const runtime = runtimeFor(ctx, callId)
  if (runtime.endReason) {
    return
  }
  runtime.endReason = reason
  if (runtime.capTimer) {
    ctx.clearTimeout(runtime.capTimer)
    runtime.capTimer = null
  }
  ctx.store.updateCallState(callId, 'ending', ctx.now())
  ctx.onCallEnded?.(callId)
  const updated = ctx.store.getCall(callId)
  if (updated) {
    ctx.emit(callId, { type: 'call', call: updated })
  }
  ctx.emit(callId, { type: 'end_requested', callId, reason })
  runtime.endTimer = ctx.setTimeout(() => {
    finalizeCall(ctx, callId, reason)
  }, ctx.rendererEndGraceMs)
}

export function finalizeCall(
  ctx: VoiceCallRuntimeContext,
  callId: string,
  reason: VoiceCallEndReason,
  receipt?: VoiceCallReceipt
): VoiceCallRecord | null {
  ctx.onCallEnded?.(callId)
  const runtime = ctx.runtimes.get(callId)
  if (runtime) {
    clearRuntimeTimers(ctx, runtime)
    ctx.runtimes.delete(callId)
  }
  const existing = ctx.store.getCall(callId)
  if (!existing) {
    return null
  }
  if (existing.endedAt !== null) {
    return existing
  }
  const endedAt = ctx.now()
  const elapsed = Math.max(0, endedAt - existing.startedAt)
  const durationMs = Math.max(
    existing.durationMs,
    elapsed,
    receipt?.audioDurationMs ? Math.floor(receipt.audioDurationMs) : 0
  )
  const estimatedCostCny = Math.max(
    existing.estimatedCostCny,
    estimateVoiceCallCostCny(durationMs, existing.caps)
  )
  const ended = ctx.store.finishCall(callId, {
    endReason: reason,
    endedAt,
    durationMs,
    estimatedCostCny
  })
  if (ended) {
    ctx.emit(callId, { type: 'ended', call: ended })
  }
  return ended
}
