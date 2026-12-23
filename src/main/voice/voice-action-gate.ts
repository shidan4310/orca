import { randomUUID } from 'node:crypto'
import {
  VOICE_PENDING_ACTION_TTL_MS,
  type VoiceActionAuditEntry,
  type VoiceCallRecord,
  type VoiceCallServerEvent,
  type VoicePendingAction,
  type VoicePendingActionDecisionSource
} from '../../shared/realtime-voice/voice-call-types'
import { VoiceCallError } from './voice-call-error'
import {
  appendActionAudit,
  authAuditBase,
  completeAuthorizedAction
} from './voice-action-gate-audit'
import { VoicePendingRuntime } from './voice-action-gate-pending'
import type { VoiceActionAuthorization } from './voice-action-gate-types'
import { classifyVoiceAction } from './voice-action-policy'
import type { VoiceCallStore } from './voice-call-store'

export type VoiceActionGateDeps = {
  store: VoiceCallStore
  emit: (callId: string, event: VoiceCallServerEvent) => void
  now?: () => number
  ttlMs?: number
  setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
}

export type VoiceActionGateRequest = {
  method: string
  params: unknown
  sessionIds: readonly (string | undefined)[]
}

export class VoiceActionGate {
  private readonly store: VoiceCallStore
  private readonly emit: VoiceActionGateDeps['emit']
  private readonly now: () => number
  private readonly ttlMs: number
  private readonly pending: VoicePendingRuntime

  constructor(deps: VoiceActionGateDeps) {
    this.store = deps.store
    this.emit = deps.emit
    this.now = deps.now ?? Date.now
    this.ttlMs = deps.ttlMs ?? VOICE_PENDING_ACTION_TTL_MS
    this.pending = new VoicePendingRuntime({
      store: deps.store,
      now: this.now,
      setTimer: deps.setTimer ?? ((callback, ms) => setTimeout(callback, ms)),
      clearTimer: deps.clearTimer ?? ((handle) => clearTimeout(handle)),
      emitPending: (action) => this.emit(action.callId, { type: 'pending_action', action })
    })
  }

  /** Returns null for a non-voice caller; throws typed VoiceCallError for a gated decision. */
  async authorize(request: VoiceActionGateRequest): Promise<VoiceActionAuthorization | null> {
    const call = this.findVoiceCall(request.sessionIds)
    if (!call) {
      return null
    }
    const policy = classifyVoiceAction(request.method, request.params)
    const audit = authAuditBase(call, request.method, policy, request.params)
    const now = this.now()
    if (policy.category === 'read' || policy.category === 'direct') {
      appendActionAudit(this.store, audit, 'allowed', null, null, null, now)
      return { method: request.method, policy, audit, pendingActionId: null, decisionSource: null }
    }
    if (policy.category === 'deny_external') {
      appendActionAudit(
        this.store,
        audit,
        'refused',
        null,
        null,
        'voice_action_external_denied',
        now
      )
      throw new VoiceCallError('voice_action_external_denied')
    }
    if (!this.isCallActive(call)) {
      appendActionAudit(this.store, audit, 'expired', null, null, 'voice_action_expired', now)
      throw new VoiceCallError('voice_action_expired')
    }
    if (this.store.getOpenPendingActionForCall(call.callId)) {
      appendActionAudit(this.store, audit, 'refused', null, null, 'voice_action_pending', now)
      throw new VoiceCallError('voice_action_pending')
    }
    const action: VoicePendingAction = {
      id: randomUUID(),
      callId: call.callId,
      botId: call.botId,
      voiceSessionId: call.voiceSessionId,
      turnId: null,
      kind: request.method,
      risk: policy.risk,
      summary: policy.summary,
      argsDigest: audit.argsDigest ?? '',
      requiredSource: policy.requiredSource ?? 'voice',
      expiresAt: now + this.ttlMs,
      status: 'pending',
      decisionSource: null,
      decidedAt: null,
      executedAt: null,
      error: null,
      createdAt: now,
      updatedAt: now
    }
    if (!this.store.createPendingAction(action)) {
      appendActionAudit(this.store, audit, 'refused', null, null, 'voice_action_pending', now)
      throw new VoiceCallError('voice_action_pending')
    }
    appendActionAudit(this.store, audit, 'pending', action.id, null, null, now)
    this.emitPending(action)
    await this.pending.waitForDecision(action)
    const decided = this.store.getPendingAction(action.id)
    if (
      !decided ||
      decided.status !== 'approved' ||
      !this.isCallActive(this.store.getCall(call.callId))
    ) {
      if (decided?.status === 'approved') {
        this.pending.expireApproved(action.id)
      }
      throw new VoiceCallError('voice_action_expired')
    }
    return {
      method: request.method,
      policy,
      audit,
      pendingActionId: action.id,
      decisionSource: decided.decisionSource
    }
  }

  decideFromUi(actionId: string, decision: 'approved' | 'denied'): VoicePendingAction {
    return this.pending.decideFromUi(actionId, decision)
  }

  handleUserTranscript(callId: string, text: string): void {
    this.pending.handleUserTranscript(callId, text)
  }

  expireForCall(callId: string): void {
    this.pending.expireForCall(callId)
  }

  recoverOnStartup(): void {
    this.pending.recoverOnStartup()
  }

  complete(handle: VoiceActionAuthorization | null, error?: unknown): void {
    completeAuthorizedAction(this.store, handle, error, error !== undefined, this.now(), (action) =>
      this.emitPending(action)
    )
  }

  dispose(): void {
    this.pending.dispose()
  }

  private findVoiceCall(sessionIds: readonly (string | undefined)[]): VoiceCallRecord | null {
    for (const sessionId of sessionIds) {
      if (!sessionId) {
        continue
      }
      const call = this.store.getLatestCallForVoiceSession(sessionId)
      if (call) {
        return call
      }
    }
    return null
  }

  private isCallActive(call: VoiceCallRecord | null): boolean {
    return (
      call !== null && call.endedAt === null && call.state !== 'ending' && call.state !== 'ended'
    )
  }

  private emitPending(action: VoicePendingAction): void {
    this.emit(action.callId, { type: 'pending_action', action })
  }
}

export type { VoiceActionAuthorization, AuditBase } from './voice-action-gate-types'
export type { VoiceActionPolicy } from './voice-action-policy'
export type { VoiceActionAuditEntry, VoicePendingActionDecisionSource }
