import {
  isAgentJournalPromptIntent,
  type AgentJournalApprovalItem,
  type AgentJournalApprovalSubject,
  type AgentJournalFreeTextInput,
  type AgentJournalPromptOption,
  type AgentJournalQuestion,
  type AgentJournalQuestionItem,
  type AgentJournalRenderItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type {
  VoiceProviderPrompt,
  VoiceProviderPromptApproval,
  VoiceProviderPromptQuestion
} from '../../shared/realtime-voice/voice-provider-prompt'

const MAX_TITLE = 4_000
const MAX_TEXT = 4_000
const MAX_DETAIL = 16_000
const MAX_OPTION_LABEL = 2_000
const MAX_PREVIEW = 8_000
const MAX_OPTIONS = 128
const MAX_QUESTIONS = 32
const MAX_ID = 1_024

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clampText(value: unknown, max = MAX_TEXT): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  if (Array.from(value).length <= max) {
    return value
  }
  return Array.from(value).slice(0, max).join('')
}

function clampId(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value !== value.trim()) {
    return undefined
  }
  return value.length <= MAX_ID ? value : undefined
}

function convertOption(value: unknown): AgentJournalPromptOption | null {
  if (!isRecord(value)) {
    return null
  }
  const option = value
  const id = clampId(option.id)
  const label = clampText(option.label, MAX_OPTION_LABEL)
  if (!id || label === undefined) {
    return null
  }
  const description = clampText(option.description)
  const preview = clampText(option.preview, MAX_PREVIEW)
  const intent = isAgentJournalPromptIntent(option.intent) ? option.intent : undefined
  return {
    id,
    label,
    ...(description !== undefined ? { description } : {}),
    ...(preview !== undefined ? { preview } : {}),
    ...(intent ? { intent } : {}),
    ...(option.sessionOnly === true ? { sessionOnly: true } : {})
  }
}

function convertOptions(value: unknown): AgentJournalPromptOption[] {
  if (!Array.isArray(value)) {
    return []
  }
  const options: AgentJournalPromptOption[] = []
  for (const entry of value.slice(0, MAX_OPTIONS)) {
    const option = convertOption(entry)
    if (option) {
      options.push(option)
    }
  }
  return options
}

function convertFreeTextInput(value: unknown): AgentJournalFreeTextInput | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const input = value
  const initialValue = clampText(input.initialValue)
  const placeholder = clampText(input.placeholder)
  const converted: AgentJournalFreeTextInput = {
    ...(input.allowEmpty === true ? { allowEmpty: true } : {}),
    ...(input.multiline === true ? { multiline: true } : {}),
    ...(initialValue !== undefined ? { initialValue } : {}),
    ...(placeholder !== undefined ? { placeholder } : {}),
    ...(input.typedValue === true ? { typedValue: true } : {})
  }
  return Object.keys(converted).length > 0 ? converted : undefined
}

function convertQuestion(value: unknown): AgentJournalQuestion | null {
  if (!isRecord(value)) {
    return null
  }
  const question = value
  const id = clampId(question.id)
  const text = clampText(question.question)
  if (!id || text === undefined) {
    return null
  }
  const header = clampText(question.header)
  const freeTextQuestionId = clampId(question.freeTextQuestionId)
  const freeTextInput = convertFreeTextInput(question.freeTextInput)
  return {
    id,
    question: text,
    ...(header !== undefined ? { header } : {}),
    multiSelect: question.multiSelect === true,
    options: convertOptions(question.options),
    ...(freeTextQuestionId ? { freeTextQuestionId } : {}),
    ...(freeTextInput ? { freeTextInput } : {}),
    ...(question.skippable === true ? { skippable: true } : {})
  }
}

function convertSubject(value: unknown): AgentJournalApprovalSubject | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const subject = value
  if (subject.kind === 'plan') {
    const text = clampText(subject.text, MAX_DETAIL)
    if (text === undefined) {
      return undefined
    }
    const filePath = clampText(subject.filePath, MAX_TEXT)
    return { kind: 'plan', text, ...(filePath !== undefined ? { filePath } : {}) }
  }
  if (subject.kind === 'url') {
    const url = clampText(subject.url, 2_000)
    if (url === undefined) {
      return undefined
    }
    return {
      kind: 'url',
      url,
      ...(typeof subject.completedAt === 'number' ? { completedAt: subject.completedAt } : {})
    }
  }
  return undefined
}

function convertApproval(
  item: AgentJournalRenderItem,
  body: AgentJournalApprovalItem,
  callId: string,
  delegationId: string | null
): VoiceProviderPromptApproval | null {
  const title = clampText(body.title, MAX_TITLE)
  if (title === undefined) {
    return null
  }
  const displayName = clampText(body.displayName)
  const toolName = clampText(body.toolName)
  const description = clampText(body.description, MAX_DETAIL)
  const decisionReason = clampText(body.decisionReason, MAX_DETAIL)
  const blockedPath = clampText(body.blockedPath, MAX_TEXT)
  const detail = body.detail === null ? null : (clampText(body.detail, MAX_DETAIL) ?? null)
  const subject = convertSubject(body.subject)
  return {
    kind: 'approval',
    callId,
    itemId: item.itemId,
    revision: item.revision,
    delegationId,
    status: 'pending',
    title,
    ...(displayName !== undefined ? { displayName } : {}),
    ...(toolName !== undefined ? { toolName } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(decisionReason !== undefined ? { decisionReason } : {}),
    ...(blockedPath !== undefined ? { blockedPath } : {}),
    ...(subject !== undefined ? { subject } : {}),
    detail,
    ...(body.declineFeedback === true ? { declineFeedback: true } : {}),
    options: convertOptions(body.options)
  }
}

function convertQuestionItem(
  item: AgentJournalRenderItem,
  body: AgentJournalQuestionItem,
  callId: string,
  delegationId: string | null
): VoiceProviderPromptQuestion | null {
  const question = clampText(body.question, MAX_TITLE)
  if (question === undefined) {
    return null
  }
  const questions = Array.isArray(body.questions)
    ? body.questions
        .slice(0, MAX_QUESTIONS)
        .map(convertQuestion)
        .filter((entry): entry is AgentJournalQuestion => entry !== null)
    : undefined
  const freeTextQuestionId = clampId(body.freeTextQuestionId)
  const freeTextInput = convertFreeTextInput(body.freeTextInput)
  return {
    kind: 'question',
    callId,
    itemId: item.itemId,
    revision: item.revision,
    delegationId,
    status: 'pending',
    question,
    options: convertOptions(body.options),
    ...(questions && questions.length > 0 ? { questions } : {}),
    ...(freeTextQuestionId ? { freeTextQuestionId } : {}),
    ...(freeTextInput ? { freeTextInput } : {})
  }
}

/** Convert one pending journal prompt into the minimal card payload; null when not a live prompt. */
export function toVoiceProviderPrompt(
  item: AgentJournalRenderItem,
  callId: string,
  delegationId: string | null
): VoiceProviderPrompt | null {
  if (
    !item ||
    typeof item.itemId !== 'string' ||
    item.itemId.length === 0 ||
    !Number.isInteger(item.revision) ||
    item.revision <= 0
  ) {
    return null
  }
  const body = item.body
  if (
    !body ||
    (body.kind !== 'approval' && body.kind !== 'question') ||
    body.resolution?.state !== 'pending'
  ) {
    return null
  }
  return body.kind === 'approval'
    ? convertApproval(item, body, callId, delegationId)
    : convertQuestionItem(item, body, callId, delegationId)
}
