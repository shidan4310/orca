import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionSubscribeEvent } from '../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type {
  VoiceCallRecord,
  VoiceCallServerEvent
} from '../../shared/realtime-voice/voice-call-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { VoiceProviderPromptWatcher } from './voice-provider-prompt-watcher'

const CALL: VoiceCallRecord = {
  callId: 'call-1',
  botId: 'bot-1',
  hostId: 'local',
  origin: 'macos-desktop',
  voiceSessionId: '11111111-1111-4111-8111-111111111111',
  mossSessionId: 'moss-1',
  state: 'active',
  caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
  model: 'moss-live-1.1',
  startedAt: 0,
  updatedAt: 0,
  endedAt: null,
  durationMs: 0,
  estimatedCostCny: 0,
  endReason: null,
  lastErrorCode: null
}

const PENDING = {
  state: 'pending' as const,
  selectedOptionId: null,
  resolvedBy: null,
  resolvedAt: null
}

function approvalItem(itemId: string, revision = 1, sequence = 2): AgentJournalRenderItem {
  return {
    itemId,
    revision,
    sequence,
    observedAt: 10,
    body: {
      kind: 'approval',
      title: 'Run shell command',
      toolName: 'Bash',
      description: 'git status',
      detail: '{"command":"git status"}',
      subject: { kind: 'plan', text: 'Plan body', filePath: '/tmp/plan.md' },
      options: [
        { id: 'allow', label: 'Allow', intent: 'allow_once' },
        { id: 'deny', label: 'Deny', intent: 'reject_once' }
      ],
      resolution: PENDING
    }
  }
}

function questionItem(itemId: string, revision = 1, sequence = 4): AgentJournalRenderItem {
  return {
    itemId,
    revision,
    sequence,
    observedAt: 11,
    body: {
      kind: 'question',
      question: 'Which branch?',
      options: [{ id: 'main', label: 'main' }],
      freeTextQuestionId: 'q1',
      freeTextInput: { placeholder: 'Branch name' },
      resolution: PENDING
    }
  }
}

function fakeHost() {
  let emit: ((event: AgentSessionSubscribeEvent) => void) | null = null
  const unsubscribe = vi.fn()
  const subscribe = vi.fn(async (input: { emit: (event: AgentSessionSubscribeEvent) => void }) => {
    emit = input.emit
    return unsubscribe
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: watcher calls only subscribe on the host.
  const host = { subscribe } as unknown as StructuredAgentSessionHost
  return {
    host,
    subscribe,
    unsubscribe,
    emit: (event: unknown) => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests pass minimal subscription frames; malformed ones are intentionally ignored.
      emit?.(event as AgentSessionSubscribeEvent)
    }
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
  }
}

function setup(options: { delegationId?: string | null } = {}) {
  const host = fakeHost()
  const events: Extract<VoiceCallServerEvent, { type: 'provider_prompt' }>[] = []
  const watcher = new VoiceProviderPromptWatcher({
    emit: (_callId, event) => events.push(event),
    getDelegationId: () => options.delegationId ?? 'del-1',
    requireHost: async () => host.host
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake runtime is only passed through to the injected host lookup.
  return { watcher, host, events, runtime: {} as OrcaRuntimeService }
}

describe('VoiceProviderPromptWatcher', () => {
  it('projects pending approvals and questions, attaches delegation id, and clears on resolution', async () => {
    const { watcher, host, events, runtime } = setup()
    watcher.startCall(CALL, runtime)
    await flush()
    expect(host.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'voice-provider-prompts:call-1',
        sessionId: CALL.voiceSessionId
      })
    )

    host.emit({
      type: 'snapshot',
      sessionId: CALL.voiceSessionId,
      fence: 3,
      page: { items: [approvalItem('approval-1')] }
    })
    expect(events.at(-1)).toMatchObject({
      type: 'provider_prompt',
      callId: 'call-1',
      prompt: {
        kind: 'approval',
        callId: 'call-1',
        itemId: 'approval-1',
        revision: 1,
        delegationId: 'del-1',
        status: 'pending',
        title: 'Run shell command',
        options: [
          { id: 'allow', label: 'Allow' },
          { id: 'deny', label: 'Deny' }
        ]
      }
    })
    expect(watcher.getPrompts('call-1')).toHaveLength(1)
    expect(watcher.getFence('call-1')).toBe(3)

    const resolvedApproval = approvalItem('approval-1', 2, 2)
    if (resolvedApproval.body.kind !== 'approval') {
      throw new Error('expected approval body')
    }
    host.emit({
      type: 'batch',
      sessionId: CALL.voiceSessionId,
      fence: 4,
      batch: {
        cursor: { epoch: 'e', sequence: 4 },
        items: [
          {
            ...resolvedApproval,
            body: {
              ...resolvedApproval.body,
              resolution: {
                ...PENDING,
                state: 'resolved' as const,
                selectedOptionId: 'allow',
                resolvedBy: 'desktop',
                resolvedAt: 12
              }
            }
          }
        ],
        removedItemIds: [],
        submissions: []
      }
    })
    expect(events.at(-1)).toMatchObject({ type: 'provider_prompt', prompt: null, prompts: [] })
    expect(watcher.getFence('call-1')).toBe(4)

    host.emit({
      type: 'batch',
      sessionId: CALL.voiceSessionId,
      batch: {
        cursor: { epoch: 'e', sequence: 5 },
        items: [questionItem('question-1')],
        removedItemIds: [],
        submissions: []
      }
    })
    expect(events.at(-1)).toMatchObject({
      prompt: {
        kind: 'question',
        callId: 'call-1',
        itemId: 'question-1',
        revision: 1,
        delegationId: 'del-1',
        question: 'Which branch?',
        freeTextQuestionId: 'q1',
        freeTextInput: { placeholder: 'Branch name' }
      }
    })
    watcher.dispose()
  })

  it('supports multiple prompts in order, stale lookup errors, removal, and stop clears', async () => {
    const { watcher, host, events, runtime } = setup()
    watcher.startCall(CALL, runtime)
    await flush()
    host.emit({
      type: 'snapshot',
      sessionId: CALL.voiceSessionId,
      fence: 1,
      page: { items: [questionItem('question-2', 1, 7), approvalItem('approval-1', 1, 2)] }
    })
    expect(events.at(-1)?.prompts.map((entry) => entry.itemId)).toEqual([
      'approval-1',
      'question-2'
    ])
    expect(
      watcher.findPrompt('call-1', CALL.voiceSessionId, 'approval-1', 1, 'approval')
    ).toMatchObject({
      ok: true,
      prompt: { itemId: 'approval-1' }
    })
    expect(watcher.findPrompt('call-1', CALL.voiceSessionId, 'approval-1', 2, 'approval')).toEqual({
      ok: false,
      error: 'voice_prompt_stale'
    })
    expect(watcher.findPrompt('call-1', CALL.voiceSessionId, 'approval-1', 1, 'question')).toEqual({
      ok: false,
      error: 'voice_prompt_stale'
    })
    expect(watcher.findPrompt('call-1', 'other-session', 'approval-1', 1, 'approval')).toEqual({
      ok: false,
      error: 'voice_prompt_not_pending'
    })

    watcher.removePrompt('call-1', 'approval-1')
    expect(events.at(-1)?.prompts.map((entry) => entry.itemId)).toEqual(['question-2'])
    watcher.stopCall('call-1')
    expect(events.at(-1)).toMatchObject({ type: 'provider_prompt', prompt: null, prompts: [] })
    expect(host.unsubscribe).toHaveBeenCalledTimes(1)
    expect(watcher.getPrompts('call-1')).toEqual([])
  })

  it('ignores malformed frames and subscribe failures without throwing', async () => {
    const watcher = new VoiceProviderPromptWatcher({
      emit: () => {},
      requireHost: async () => {
        throw new Error('missing host')
      }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: failed host lookup ignores the runtime object.
    watcher.startCall(CALL, {} as OrcaRuntimeService)
    await flush()
    expect(watcher.getPrompts('call-1')).toEqual([])

    const { watcher: second, host, events, runtime } = setup()
    second.startCall(CALL, runtime)
    await flush()
    expect(() => host.emit({ type: 'batch' })).not.toThrow()
    expect(events).toEqual([])
    second.dispose()
  })
})
