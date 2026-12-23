import type {
  VoiceActionAuditEntry,
  VoicePendingAction,
  VoicePendingActionDecisionSource
} from '../../shared/realtime-voice/voice-call-types'
import type { VoiceActionPolicy } from './voice-action-policy'

export type AuditBase = Pick<
  VoiceActionAuditEntry,
  'callId' | 'botId' | 'voiceSessionId' | 'turnId' | 'kind' | 'risk' | 'summary' | 'argsDigest'
>

export type VoiceActionAuthorization = {
  method: string
  policy: VoiceActionPolicy
  audit: AuditBase
  pendingActionId: string | null
  decisionSource: VoicePendingActionDecisionSource | null
}

export type PendingWaiter = {
  action: VoicePendingAction
  resolve: (decision: 'approved') => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  started: boolean
}

export type PendingAudit = (
  base: AuditBase,
  outcome: VoiceActionAuditEntry['outcome'],
  pendingActionId: string | null,
  source: VoicePendingActionDecisionSource | null,
  error: string | null
) => void

export type EmitPending = (action: VoicePendingAction) => void
