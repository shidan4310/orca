import type {
  AgentJournalApprovalSubject,
  AgentJournalFreeTextInput,
  AgentJournalPromptOption,
  AgentJournalQuestion
} from '../agent-session/journal/agent-session-journal-types'
import type { AgentSessionQuestionAnswer } from '../agent-session/requests/prompts/agent-session-question-answer'

type VoiceProviderPromptBase = {
  callId: string
  itemId: string
  revision: number
  delegationId: string | null
  status: 'pending'
}

export type VoiceProviderPromptApproval = VoiceProviderPromptBase & {
  kind: 'approval'
  title: string
  displayName?: string
  toolName?: string
  description?: string
  decisionReason?: string
  blockedPath?: string
  subject?: AgentJournalApprovalSubject
  detail: string | null
  declineFeedback?: true
  options: AgentJournalPromptOption[]
}

export type VoiceProviderPromptQuestion = VoiceProviderPromptBase & {
  kind: 'question'
  question: string
  options: AgentJournalPromptOption[]
  questions?: AgentJournalQuestion[]
  freeTextQuestionId?: string
  freeTextInput?: AgentJournalFreeTextInput
}

export type VoiceProviderPrompt = VoiceProviderPromptApproval | VoiceProviderPromptQuestion

export type VoiceProviderPromptResponse =
  | { kind: 'approval'; optionId: string; feedback?: string }
  | { kind: 'question'; answers: AgentSessionQuestionAnswer[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOption(value: unknown): value is AgentJournalPromptOption {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.label === 'string' &&
    (value.description === undefined || typeof value.description === 'string') &&
    (value.preview === undefined || typeof value.preview === 'string') &&
    (value.intent === undefined || typeof value.intent === 'string') &&
    (value.sessionOnly === undefined || typeof value.sessionOnly === 'boolean')
  )
}

function isOptions(value: unknown): value is AgentJournalPromptOption[] {
  return Array.isArray(value) && value.every(isOption)
}

function isFreeTextInput(value: unknown): value is AgentJournalFreeTextInput {
  return (
    isRecord(value) &&
    (value.allowEmpty === undefined || typeof value.allowEmpty === 'boolean') &&
    (value.multiline === undefined || typeof value.multiline === 'boolean') &&
    (value.initialValue === undefined || typeof value.initialValue === 'string') &&
    (value.placeholder === undefined || typeof value.placeholder === 'string') &&
    (value.typedValue === undefined || typeof value.typedValue === 'boolean')
  )
}

function isQuestion(value: unknown): value is AgentJournalQuestion {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.question === 'string' &&
    (value.header === undefined || typeof value.header === 'string') &&
    typeof value.multiSelect === 'boolean' &&
    isOptions(value.options) &&
    (value.freeTextQuestionId === undefined || typeof value.freeTextQuestionId === 'string') &&
    (value.freeTextInput === undefined || isFreeTextInput(value.freeTextInput)) &&
    (value.skippable === undefined || typeof value.skippable === 'boolean')
  )
}

export function isVoiceProviderPrompt(value: unknown): value is VoiceProviderPrompt {
  if (
    !isRecord(value) ||
    typeof value.callId !== 'string' ||
    typeof value.itemId !== 'string' ||
    typeof value.revision !== 'number' ||
    !Number.isInteger(value.revision) ||
    value.revision <= 0 ||
    value.status !== 'pending' ||
    (value.delegationId !== null && typeof value.delegationId !== 'string') ||
    !isOptions(value.options)
  ) {
    return false
  }
  if (value.kind === 'approval') {
    return (
      typeof value.title === 'string' &&
      (value.detail === null || typeof value.detail === 'string') &&
      (value.displayName === undefined || typeof value.displayName === 'string') &&
      (value.toolName === undefined || typeof value.toolName === 'string') &&
      (value.description === undefined || typeof value.description === 'string') &&
      (value.decisionReason === undefined || typeof value.decisionReason === 'string') &&
      (value.blockedPath === undefined || typeof value.blockedPath === 'string') &&
      (value.declineFeedback === undefined || typeof value.declineFeedback === 'boolean')
    )
  }
  if (value.kind === 'question') {
    return (
      typeof value.question === 'string' &&
      (value.questions === undefined ||
        (Array.isArray(value.questions) && value.questions.every(isQuestion))) &&
      (value.freeTextQuestionId === undefined || typeof value.freeTextQuestionId === 'string') &&
      (value.freeTextInput === undefined || isFreeTextInput(value.freeTextInput))
    )
  }
  return false
}
