import type {
  VoicePendingAction,
  VoicePendingActionDecisionSource
} from '../../shared/realtime-voice/voice-call-types'
import { VoiceCallError, type VoiceCallErrorCode } from './voice-call-error'
import { parseVoiceTranscriptDecision } from './voice-action-digest'
import { appendActionAudit, pendingAuditBase } from './voice-action-gate-audit'
import type { EmitPending, PendingWaiter } from './voice-action-gate-types'
import type { VoiceCallStore } from './voice-call-store'

export type PendingRuntimeDeps = {
  store: VoiceCallStore
  now: () => number
  setTimer: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer: (handle: ReturnType<typeof setTimeout>) => void
  emitPending: EmitPending
}

type WrongSourceError =
  | 'voice_action_expired'
  | 'voice_action_not_pending'
  | 'voice_action_wrong_source'

export class VoicePendingRuntime {
  private readonly store: VoiceCallStore
  private readonly now: () => number
  private readonly setTimer: PendingRuntimeDeps['setTimer']
  private readonly clearTimer: PendingRuntimeDeps['clearTimer']
  private readonly emitPending: EmitPending
  private readonly waitersById = new Map<string, PendingWaiter>()
  private readonly waitersByCall = new Map<string, PendingWaiter>()

  constructor(deps: PendingRuntimeDeps) {
    this.store = deps.store
    this.now = deps.now
    this.setTimer = deps.setTimer
    this.clearTimer = deps.clearTimer
    this.emitPending = deps.emitPending
  }

  waitForDecision(action: VoicePendingAction): Promise<'approved'> {
    return new Promise((resolve, reject) => {
      const timer = this.setTimer(
        () => this.expireAction(action.id, 'voice_action_expired'),
        Math.max(0, action.expiresAt - this.now())
      )
      const waiter: PendingWaiter = { action, resolve, reject, timer, started: false }
      this.waitersById.set(action.id, waiter)
      this.waitersByCall.set(action.callId, waiter)
    })
  }

  decideFromUi(actionId: string, decision: 'approved' | 'denied'): VoicePendingAction {
    const row = this.store.getPendingAction(actionId)
    if (!row) {
      throw new VoiceCallError('voice_action_not_found')
    }
    return this.decide(row, decision, 'ui')
  }

  handleUserTranscript(callId: string, text: string): void {
    const waiter = this.waitersByCall.get(callId)
    if (!waiter || waiter.started) {
      return
    }
    const intent = parseVoiceTranscriptDecision(text)
    if (!intent) {
      return
    }
    const row = this.store.getPendingAction(waiter.action.id)
    if (!row || row.status !== 'pending' || row.requiredSource !== 'voice') {
      return
    }
    if (row.expiresAt <= this.now()) {
      this.expireAction(row.id, 'voice_action_expired')
      return
    }
    try {
      this.decide(row, intent === 'confirm' ? 'approved' : 'denied', 'voice')
    } catch {
      // A transcript finishing after a decision or call end must not fail the call event.
    }
  }

  expireForCall(callId: string): void {
    const waiter = this.waitersByCall.get(callId)
    if (!waiter || waiter.started) {
      return
    }
    this.expireAction(waiter.action.id, 'voice_action_expired')
  }

  expireApproved(actionId: string): void {
    const row = this.store.getPendingAction(actionId)
    if (!row || row.status !== 'approved') {
      return
    }
    const expired = this.store.expirePendingAction(actionId, this.now())
    if (!expired) {
      return
    }
    appendActionAudit(
      this.store,
      pendingAuditBase(row),
      'expired',
      row.id,
      null,
      'voice_action_expired',
      this.now()
    )
    this.emitPending(expired)
  }

  recoverOnStartup(): void {
    const now = this.now()
    for (const row of this.store.listOpenPendingActions()) {
      const expired = this.store.expirePendingAction(row.id, now)
      if (expired) {
        appendActionAudit(
          this.store,
          pendingAuditBase(row),
          'expired',
          row.id,
          null,
          'backend_restart',
          now
        )
        this.emitPending(expired)
      }
    }
  }

  dispose(): void {
    for (const waiterId of Array.from(this.waitersById.keys())) {
      const waiter = this.waitersById.get(waiterId)
      if (waiter && !waiter.started) {
        this.expireAction(waiter.action.id, 'voice_action_expired')
      }
    }
  }

  private decide(
    row: VoicePendingAction,
    decision: 'approved' | 'denied',
    source: VoicePendingActionDecisionSource
  ): VoicePendingAction {
    const call = this.store.getCall(row.callId)
    if (
      row.status === 'pending' &&
      (!call || call.endedAt !== null || call.state === 'ending' || call.state === 'ended')
    ) {
      this.expireAction(row.id, 'voice_action_expired')
      throw new VoiceCallError('voice_action_expired')
    }
    if (row.status !== 'pending') {
      this.refuseDecision(
        row,
        source,
        row.status === 'expired' ? 'voice_action_expired' : 'voice_action_not_pending'
      )
    }
    if (row.expiresAt <= this.now()) {
      this.expireAction(row.id, 'voice_action_expired')
      throw new VoiceCallError('voice_action_expired')
    }
    if (source !== row.requiredSource) {
      this.refuseDecision(row, source, 'voice_action_wrong_source')
    }
    const waiter = this.waitersById.get(row.id)
    if (!waiter) {
      this.refuseDecision(row, source, 'voice_action_not_pending')
    }
    const decidedAt = this.now()
    const resolved = this.store.decidePendingAction(row.id, {
      status: decision,
      source,
      decidedAt
    })
    if (!resolved) {
      this.removeWaiter(waiter)
      waiter.reject(new VoiceCallError('voice_action_expired'))
      this.refuseDecision(row, source, 'voice_action_not_pending')
    }
    this.removeWaiter(waiter)
    appendActionAudit(this.store, pendingAuditBase(row), decision, row.id, source, null, decidedAt)
    this.emitPending(resolved)
    if (decision === 'approved') {
      waiter.resolve('approved')
    } else {
      waiter.reject(new VoiceCallError('voice_action_denied'))
    }
    return resolved
  }

  private refuseDecision(
    row: VoicePendingAction,
    source: VoicePendingActionDecisionSource,
    error: WrongSourceError
  ): never {
    appendActionAudit(
      this.store,
      pendingAuditBase(row),
      'refused',
      row.id,
      source,
      error,
      this.now()
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: WrongSourceError is the literal VoiceCallErrorCode union member for this refusal.
    throw new VoiceCallError(error as VoiceCallErrorCode)
  }

  private expireAction(actionId: string, reason: string): void {
    const waiter = this.waitersById.get(actionId)
    if (waiter?.started) {
      return
    }
    const row = this.store.getPendingAction(actionId)
    if (!row || (row.status !== 'pending' && row.status !== 'approved')) {
      if (waiter) {
        this.removeWaiter(waiter)
        waiter.reject(new VoiceCallError('voice_action_expired'))
      }
      return
    }
    const expired = this.store.expirePendingAction(actionId, this.now())
    if (!expired) {
      if (waiter) {
        this.removeWaiter(waiter)
        waiter.reject(new VoiceCallError('voice_action_expired'))
      }
      return
    }
    appendActionAudit(
      this.store,
      pendingAuditBase(row),
      'expired',
      row.id,
      null,
      reason,
      this.now()
    )
    this.emitPending(expired)
    if (waiter) {
      this.removeWaiter(waiter)
      waiter.reject(new VoiceCallError('voice_action_expired'))
    }
  }

  private removeWaiter(waiter: PendingWaiter): void {
    this.clearTimer(waiter.timer)
    if (this.waitersById.get(waiter.action.id) === waiter) {
      this.waitersById.delete(waiter.action.id)
    }
    if (this.waitersByCall.get(waiter.action.callId) === waiter) {
      this.waitersByCall.delete(waiter.action.callId)
    }
  }
}
