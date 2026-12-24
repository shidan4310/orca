import { useTranslate } from '@/i18n/use-translate'
import type {
  AgentJournalApprovalItem,
  AgentJournalResolution
} from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionPromptQuestions } from '../../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { chatApprovalFromJournal } from '../../../../shared/native-chat/input/native-chat-interactive-prompt'
import {
  structuredQuestionAnswers,
  structuredQuestionCard
} from '../../../../shared/native-chat/input/questions/structured-agent-question-card'
import type {
  VoiceProviderPrompt,
  VoiceProviderPromptApproval,
  VoiceProviderPromptResponse
} from '../../../../shared/realtime-voice/voice-provider-prompt'
import { NativeChatApprovalCard } from '../native-chat/prompts/NativeChatApprovalCard'
import { NativeChatQuestionCard } from '../native-chat/prompts/NativeChatQuestionCard'
import { sayNativeChatApprovalTranslated } from '../native-chat/prompts/native-chat-interactive-prompt'
import { voiceCallErrorCopy } from './voice-call-copy'

const PENDING_RESOLUTION: AgentJournalResolution = {
  state: 'pending',
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
}

export type VoiceProviderPromptInFlight = {
  itemId: string
  revision: number
  kind: VoiceProviderPrompt['kind']
  optionId?: string
}

export type VoiceProviderPromptError = {
  itemId: string
  revision: number
  kind: VoiceProviderPrompt['kind']
  code: string
}

export type VoiceProviderPromptCardProps = {
  prompts: readonly VoiceProviderPrompt[]
  inFlight: VoiceProviderPromptInFlight | null
  error: VoiceProviderPromptError | null
  onRespond: (prompt: VoiceProviderPrompt, response: VoiceProviderPromptResponse) => void
}

function approvalBody(prompt: VoiceProviderPromptApproval): AgentJournalApprovalItem {
  return {
    kind: 'approval',
    title: prompt.title,
    ...(prompt.displayName !== undefined ? { displayName: prompt.displayName } : {}),
    ...(prompt.toolName !== undefined ? { toolName: prompt.toolName } : {}),
    ...(prompt.description !== undefined ? { description: prompt.description } : {}),
    ...(prompt.decisionReason !== undefined ? { decisionReason: prompt.decisionReason } : {}),
    ...(prompt.blockedPath !== undefined ? { blockedPath: prompt.blockedPath } : {}),
    ...(prompt.subject !== undefined ? { subject: prompt.subject } : {}),
    ...(prompt.declineFeedback === true ? { declineFeedback: true } : {}),
    detail: prompt.detail,
    options: prompt.options,
    resolution: PENDING_RESOLUTION
  }
}

function matches(error: VoiceProviderPromptError | null, prompt: VoiceProviderPrompt): boolean {
  return (
    error !== null &&
    error.itemId === prompt.itemId &&
    error.revision === prompt.revision &&
    error.kind === prompt.kind
  )
}

function matchesInFlight(
  inFlight: VoiceProviderPromptInFlight | null,
  prompt: VoiceProviderPrompt
): boolean {
  return (
    inFlight !== null &&
    inFlight.itemId === prompt.itemId &&
    inFlight.revision === prompt.revision &&
    inFlight.kind === prompt.kind
  )
}

function PromptError({ code }: { code: string }): React.JSX.Element {
  const t = useTranslate()
  return (
    <p role="alert" className="px-1 text-xs text-destructive">
      {voiceCallErrorCopy(t, code)}
    </p>
  )
}

export function VoiceProviderPromptCard({
  prompts,
  inFlight,
  error,
  onRespond
}: VoiceProviderPromptCardProps): React.JSX.Element | null {
  const t = useTranslate()
  if (prompts.length === 0) {
    return null
  }
  return (
    <section
      aria-label={t('components.voice.providerPrompt.regionLabel', 'Agent needs your input')}
      aria-busy={inFlight !== null}
      className="max-h-[min(60vh,28rem)] space-y-2 overflow-y-auto scrollbar-sleek pr-0.5"
    >
      <div className="flex items-center justify-between gap-2 px-0.5 text-[11px] font-medium text-muted-foreground">
        <span>{t('components.voice.providerPrompt.heading', 'Agent needs your input')}</span>
        {prompts.length > 1 ? (
          <span>
            {t('components.voice.providerPrompt.waitingCount', '{{count}} waiting', {
              count: prompts.length
            })}
          </span>
        ) : null}
      </div>
      {prompts.map((prompt) => {
        const busy = inFlight !== null
        const busyOptionId = matchesInFlight(inFlight, prompt) ? inFlight?.optionId : undefined
        const errorCode = matches(error, prompt) ? error?.code : undefined
        if (prompt.kind === 'approval') {
          return (
            <div key={`${prompt.itemId}:${prompt.revision}`} className="space-y-1.5">
              <NativeChatApprovalCard
                approval={chatApprovalFromJournal(
                  approvalBody(prompt),
                  sayNativeChatApprovalTranslated
                )}
                placement="stacked"
                onChoose={(optionId) => onRespond(prompt, { kind: 'approval', optionId })}
                isSubmitting={busy}
                submittingOption={busyOptionId}
              />
              {errorCode ? <PromptError code={errorCode} /> : null}
            </div>
          )
        }
        const questions = agentSessionPromptQuestions({
          question: prompt.question,
          options: prompt.options,
          ...(prompt.questions && prompt.questions.length > 0
            ? { questions: prompt.questions }
            : {}),
          ...(prompt.freeTextQuestionId ? { freeTextQuestionId: prompt.freeTextQuestionId } : {}),
          ...(prompt.freeTextInput ? { freeTextInput: prompt.freeTextInput } : {})
        })
        const card = structuredQuestionCard(questions)
        return (
          <div key={`${prompt.itemId}:${prompt.revision}`} className="space-y-1.5">
            <NativeChatQuestionCard
              prompt={card.prompt}
              memoryKey={`voice-provider-prompt:${prompt.itemId}:${prompt.revision}`}
              allowOther={card.allowOther}
              freeTextInputs={card.freeTextInputs}
              isSubmitting={busy}
              onAnswer={(selections) => {
                const answers = structuredQuestionAnswers(questions, selections)
                if (answers) {
                  onRespond(prompt, { kind: 'question', answers })
                }
              }}
            />
            {errorCode ? <PromptError code={errorCode} /> : null}
          </div>
        )
      })}
    </section>
  )
}
