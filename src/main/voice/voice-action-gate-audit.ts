import type {
  VoiceActionAuditEntry,
  VoiceCallRecord,
  VoicePendingAction,
  VoicePendingActionDecisionSource
} from '../../shared/realtime-voice/voice-call-types'
import { VoiceCallError } from './voice-call-error'
import { voiceActionDigest } from './voice-action-digest'
import type { VoiceCallStore } from './voice-call-store'
import type { AuditBase, EmitPending, VoiceActionAuthorization } from './voice-action-gate-types'
import type { VoiceActionPolicy } from './voice-action-policy'

export function authAuditBase(
  call: VoiceCallRecord,
  method: string,
  policy: VoiceActionPolicy,
  params: unknown
): AuditBase {
  return {
    callId: call.callId,
    botId: call.botId,
    voiceSessionId: call.voiceSessionId,
    turnId: null,
    kind: method,
    risk: policy.risk,
    summary: policy.summary,
    argsDigest: voiceActionDigest(params)
  }
}

export function pendingAuditBase(row: VoicePendingAction): AuditBase {
  return {
    callId: row.callId,
    botId: row.botId,
    voiceSessionId: row.voiceSessionId,
    turnId: row.turnId,
    kind: row.kind,
    risk: row.risk,
    summary: row.summary,
    argsDigest: row.argsDigest
  }
}

export function appendActionAudit(
  store: VoiceCallStore,
  base: AuditBase,
  outcome: VoiceActionAuditEntry['outcome'],
  pendingActionId: string | null,
  source: VoicePendingActionDecisionSource | null,
  error: string | null,
  at: number
): void {
  store.appendActionAudit({
    ...base,
    pendingActionId,
    outcome,
    source,
    error,
    at
  })
}

export function safeErrorCode(error: unknown): string {
  if (error instanceof VoiceCallError) {
    return error.code
  }
  if (error instanceof Error && 'code' in error && typeof error.code === 'string') {
    return error.code.slice(0, 128)
  }
  return 'action_failed'
}

export function completeAuthorizedAction(
  store: VoiceCallStore,
  handle: VoiceActionAuthorization | null,
  error: unknown,
  hasError: boolean,
  now: number,
  emitPending: EmitPending
): void {
  if (!handle) {
    return
  }
  const code = hasError ? safeErrorCode(error) : null
  if (handle.pendingActionId) {
    const completed = store.completePendingAction(
      handle.pendingActionId,
      hasError ? 'failed' : 'executed',
      now,
      code
    )
    if (completed) {
      appendActionAudit(
        store,
        handle.audit,
        hasError ? 'failed' : 'executed',
        completed.id,
        completed.decisionSource,
        code,
        now
      )
      emitPending(completed)
    }
    return
  }
  if (hasError) {
    appendActionAudit(store, handle.audit, 'failed', null, null, code, now)
  }
}
