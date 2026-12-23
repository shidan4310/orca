import type {
  VoiceDelegationAppendEvent,
  VoiceDelegationAppendKind,
  VoiceDelegationAppendStatus,
  VoiceDelegationRequest
} from '../../shared/realtime-voice/voice-delegation-protocol'
import { buildVoiceDelegationAppendEvent } from '../../shared/realtime-voice/voice-delegation-protocol'
import type { VoiceCallStore } from './voice-call-store'
import {
  isActiveVoiceCall,
  normalizeDelegationError,
  normalizeDelegationFinal
} from './voice-delegation-text'

export type VoiceDelegationOutputDeps = {
  store: VoiceCallStore
  emitAppend: (callId: string, event: VoiceDelegationAppendEvent) => void
  recordTranscript: (input: {
    callId: string
    delegationId: string
    text: string
    at: number
  }) => void
  now: () => number
}

/** Emits append frames only while the call is active and mirrors lifecycle text into voice history. */
export class VoiceDelegationOutput {
  constructor(private readonly deps: VoiceDelegationOutputDeps) {}

  started(callId: string, request: VoiceDelegationRequest): void {
    this.record(callId, request.delegationId, `Delegation started: ${request.objective}`)
  }

  progress(
    callId: string,
    request: VoiceDelegationRequest,
    content: string,
    sequence: number
  ): void {
    this.emit(callId, request.delegationId, 'thinking', 'in_progress', content, sequence)
    this.record(callId, request.delegationId, `Delegation progress: ${content}`)
  }

  completed(callId: string, request: VoiceDelegationRequest, result: string): void {
    const content = normalizeDelegationFinal(result) ?? 'Delegated task completed.'
    this.emit(callId, request.delegationId, 'commentary', 'completed', content)
    this.record(callId, request.delegationId, `Delegation completed: ${content}`)
  }

  failed(callId: string, request: VoiceDelegationRequest, error: string): void {
    const why = normalizeDelegationError(error) || 'The delegated task failed.'
    const content =
      normalizeDelegationFinal(`Delegation failed: ${why}`) ?? 'Delegated task failed.'
    this.emit(callId, request.delegationId, 'commentary', 'failed', content)
    this.record(callId, request.delegationId, `Delegation failed: ${why}`)
  }

  cancelled(callId: string, request: VoiceDelegationRequest, reason?: string): void {
    this.record(callId, request.delegationId, `Delegation cancelled${reason ? `: ${reason}` : '.'}`)
  }

  private emit(
    callId: string,
    delegationId: string,
    kind: VoiceDelegationAppendKind,
    status: VoiceDelegationAppendStatus,
    content: string,
    sequence?: number
  ): void {
    if (!isActiveVoiceCall(this.safeCall(callId))) {
      return
    }
    const event = buildVoiceDelegationAppendEvent({
      delegationId,
      kind,
      status,
      content,
      ...(sequence !== undefined ? { sequence } : {})
    })
    if (!event) {
      return
    }
    try {
      this.deps.emitAppend(callId, event)
    } catch {
      // A listener error must not strand the delegation state machine.
    }
  }

  private record(callId: string, delegationId: string, text: string): void {
    try {
      if (!this.safeCall(callId)) {
        return
      }
      this.deps.recordTranscript({
        callId,
        delegationId,
        text,
        at: this.deps.now()
      })
    } catch {
      // Store may be closing; late lifecycle records stay best-effort.
    }
  }

  private safeCall(callId: string) {
    try {
      return this.deps.store.getCall(callId)
    } catch {
      return null
    }
  }
}
