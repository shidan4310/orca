import {
  estimateVoiceCallCostCny,
  type VoiceCallClientEvent,
  type VoiceCallClientEventInput,
  type VoiceCallRecord,
  type VoiceTranscriptEvent
} from '../../shared/realtime-voice/voice-call-types'
import { VoiceCallError } from './voice-call-error'
import { checkCapThresholds, finalizeCall } from './voice-call-lifecycle'
import {
  runtimeFor,
  type CallRuntimeState,
  type VoiceCallRuntimeContext
} from './voice-call-runtime-state'

export function handleVoiceClientEvent(
  ctx: VoiceCallRuntimeContext,
  input: VoiceCallClientEventInput
): void {
  const call = ctx.store.getCall(input.callId)
  if (!call) {
    throw new VoiceCallError('voice_call_not_found')
  }
  if (call.endedAt !== null) {
    if (input.event.kind === 'closed') {
      return
    }
    throw new VoiceCallError('voice_call_not_active')
  }
  const runtime = runtimeFor(ctx, call.callId)
  const event = input.event
  switch (event.kind) {
    case 'delegation_created':
    case 'delegation_cancelled':
    case 'delegation_ack':
      return
    case 'state':
      handleStateEvent(ctx, call, runtime, event)
      return
    case 'transcript':
      handleTranscriptEvent(ctx, call, input, event)
      return
    case 'interruption':
      ctx.emit(call.callId, {
        type: 'interruption',
        callId: call.callId,
        ...(event.runId ? { runId: event.runId } : {}),
        ...(event.turnId ? { turnId: event.turnId } : {})
      })
      return
    case 'usage':
      handleUsageEvent(ctx, call, event)
      return
    case 'error':
      handleErrorEvent(ctx, call, event)
      return
    case 'closed':
      finalizeCall(
        ctx,
        call.callId,
        runtime.endReason ??
          event.reason ??
          (call.lastErrorCode ? 'provider_error' : 'user_hangup'),
        event.receipt
      )
  }
}

function handleStateEvent(
  ctx: VoiceCallRuntimeContext,
  call: VoiceCallRecord,
  runtime: CallRuntimeState,
  event: Extract<VoiceCallClientEvent, { kind: 'state' }>
): void {
  if (event.mossSessionId) {
    if (call.mossSessionId !== null && call.mossSessionId !== event.mossSessionId) {
      throw new VoiceCallError('voice_session_mismatch')
    }
    if (call.mossSessionId === null) {
      ctx.store.setMossSessionId(call.callId, event.mossSessionId, ctx.now())
      call.mossSessionId = event.mossSessionId
    }
  }
  if (event.state === 'ended') {
    const reason =
      runtime.endReason ??
      (call.lastErrorCode
        ? 'provider_error'
        : event.reason === 'renderer_lost'
          ? 'renderer_lost'
          : 'user_hangup')
    finalizeCall(ctx, call.callId, reason)
    return
  }
  if (runtime.endReason) {
    return
  }
  updateRuntimeState(ctx, call.callId, event.state === 'active' ? 'active' : 'reconnecting')
}

function handleTranscriptEvent(
  ctx: VoiceCallRuntimeContext,
  call: VoiceCallRecord,
  input: VoiceCallClientEventInput,
  event: Extract<VoiceCallClientEvent, { kind: 'transcript' }>
): void {
  const saved: VoiceTranscriptEvent = {
    callId: call.callId,
    seq: input.seq,
    at: input.at ?? ctx.now(),
    speaker: event.speaker,
    text: event.text,
    final: event.final,
    ...(event.delegationId ? { delegationId: event.delegationId } : {}),
    ...(event.itemId ? { itemId: event.itemId } : {})
  }
  if (ctx.store.appendTranscriptEvent(saved)) {
    ctx.emit(call.callId, { type: 'transcript', event: saved })
    if (saved.final && saved.speaker === 'user') {
      ctx.onUserTranscript?.(saved)
    }
  }
}

function handleUsageEvent(
  ctx: VoiceCallRuntimeContext,
  call: VoiceCallRecord,
  event: Extract<VoiceCallClientEvent, { kind: 'usage' }>
): void {
  if (event.mossSessionId) {
    if (call.mossSessionId !== null && call.mossSessionId !== event.mossSessionId) {
      throw new VoiceCallError('voice_session_mismatch')
    }
    if (call.mossSessionId === null) {
      ctx.store.setMossSessionId(call.callId, event.mossSessionId, ctx.now())
    }
  }
  const durationMs = Math.max(call.durationMs, Math.floor(event.audioDurationMs))
  const estimatedCostCny = Math.max(
    call.estimatedCostCny,
    estimateVoiceCallCostCny(durationMs, call.caps)
  )
  ctx.store.updateCallProgress(call.callId, {
    durationMs,
    estimatedCostCny,
    updatedAt: ctx.now()
  })
  const updated = ctx.store.getCall(call.callId)
  if (updated) {
    ctx.emit(call.callId, { type: 'call', call: updated })
  }
  checkCapThresholds(ctx, call.callId)
}

function handleErrorEvent(
  ctx: VoiceCallRuntimeContext,
  call: VoiceCallRecord,
  event: Extract<VoiceCallClientEvent, { kind: 'error' }>
): void {
  ctx.store.updateCallState(call.callId, call.state, ctx.now(), event.code.slice(0, 128))
  ctx.emit(call.callId, {
    type: 'error',
    callId: call.callId,
    code: event.code,
    ...(event.message ? { message: event.message } : {}),
    ...(event.retryable !== undefined ? { retryable: event.retryable } : {})
  })
}

function updateRuntimeState(
  ctx: VoiceCallRuntimeContext,
  callId: string,
  state: VoiceCallRecord['state']
): void {
  if (state === 'ended') {
    return
  }
  if (ctx.store.updateCallState(callId, state, ctx.now())) {
    const call = ctx.store.getCall(callId)
    if (call) {
      ctx.emit(callId, { type: 'call', call })
    }
  }
}
