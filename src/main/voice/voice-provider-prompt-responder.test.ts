import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionSubscribeEvent } from '../../shared/agent-session/agent-session-wire'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type {
  VoiceCallRecord,
  VoiceCallServerEvent
} from '../../shared/realtime-voice/voice-call-types'
import type { VoiceProviderPrompt } from '../../shared/realtime-voice/voice-provider-prompt'
import type { VoiceProviderPromptRespondParams } from '../../shared/rpc-contract/voice/voice-params'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { VoiceCallError } from './voice-call-error'
import { VoiceCallStore } from './voice-call-store'
import { respondToCallProviderPrompt } from './voice-provider-prompt-service'
import { respondToVoiceProviderPrompt } from './voice-provider-prompt-responder'
import { VoiceProviderPromptWatcher } from './voice-provider-prompt-watcher'

const SESSION = '11111111-1111-4111-8111-111111111111'
const CALL: VoiceCallRecord = {
  callId: 'call-1',
  botId: 'bot-1',
  hostId: 'local',
  origin: 'macos-desktop',
  voiceSessionId: SESSION,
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

const APPROVAL: VoiceProviderPrompt = {
  kind: 'approval',
  callId: 'call-1',
  itemId: 'approval-1',
  revision: 2,
  delegationId: 'del-1',
  status: 'pending',
  title: 'Run shell command',
  detail: 'git status',
  options: [
    { id: 'allow', label: 'Allow', intent: 'allow_once' },
    { id: 'deny', label: 'Deny', intent: 'reject_once' }
  ]
}

const QUESTION: VoiceProviderPrompt = {
  kind: 'question',
  callId: 'call-1',
  itemId: 'question-1',
  revision: 1,
  delegationId: 'del-1',
  status: 'pending',
  question: 'Which branch?',
  options: [{ id: 'main', label: 'main' }]
}

const CALLER = { callerKey: 'trusted-local:desktop', userClient: 'desktop' as const }

function okResult() {
  return {
    ok: true as const,
    replayed: false,
    fence: 7,
    cursor: { epoch: 'e', sequence: 1 },
    value: { itemId: 'approval-1', revision: 3, resolution: { state: 'resolved' } }
  }
}

function refusal(code: string) {
  return { ok: false as const, refusal: { code, message: 'provider refused' } }
}

function makeHost(respond: ReturnType<typeof vi.fn>, fence = 7): StructuredAgentSessionHost {
  const host = {
    respondToPrompt: respond,
    history: vi.fn(async () => ({
      ok: true as const,
      page: { fence, items: [] }
    }))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: responder calls only respondToPrompt and optional history on the fake host.
  return host as unknown as StructuredAgentSessionHost
}

describe('respondToVoiceProviderPrompt', () => {
  it('calls the native structured prompt path with a host-owned envelope and clears on success', async () => {
    const respond = vi.fn(async () => okResult())
    const host = makeHost(respond)
    const onResolved = vi.fn()
    const onStale = vi.fn()
    const params: VoiceProviderPromptRespondParams = {
      callId: 'call-1',
      kind: 'approval',
      itemId: 'approval-1',
      expectedRevision: 2,
      optionId: 'allow'
    }
    await expect(
      respondToVoiceProviderPrompt({
        call: CALL,
        prompt: APPROVAL,
        params,
        host,
        caller: CALLER,
        fence: 7,
        onResolved,
        onStale
      })
    ).resolves.toEqual({ ok: true })
    expect(onResolved).toHaveBeenCalledTimes(1)
    expect(onStale).not.toHaveBeenCalled()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mock.calls holds the caller and request passed to respondToPrompt.
    const [caller, request] = respond.mock.calls[0] as unknown as [
      typeof CALLER,
      { envelope: { sessionId: string; expectedRuntimeFence: number; payloadFingerprint: string } }
    ]
    expect(caller).toBe(CALLER)
    expect(request.envelope.sessionId).toBe(SESSION)
    expect(request.envelope.expectedRuntimeFence).toBe(7)
    expect(request.envelope.payloadFingerprint).toBe(
      structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.respondTo:approval',
        sessionId: SESSION,
        fields: { itemId: 'approval-1', expectedRevision: 2, optionId: 'allow' }
      })
    )
    expect(request).toMatchObject({
      kind: 'approval',
      itemId: 'approval-1',
      expectedRevision: 2,
      optionId: 'allow'
    })
  })

  it('passes question answers and falls back to the fetched host fence', async () => {
    const respond = vi.fn(async () => okResult())
    const host = makeHost(respond, 9)
    const answers = [{ questionId: 'q1', optionIds: ['main'] }]
    await expect(
      respondToVoiceProviderPrompt({
        call: CALL,
        prompt: QUESTION,
        params: {
          callId: 'call-1',
          kind: 'question',
          itemId: 'question-1',
          expectedRevision: 1,
          answers
        },
        host,
        caller: CALLER,
        fence: null,
        onResolved: vi.fn(),
        onStale: vi.fn()
      })
    ).resolves.toEqual({ ok: true })
    expect(host.history).toHaveBeenCalledWith({ sessionId: SESSION, direction: 'tail', limit: 1 })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mock.calls holds the request passed to respondToPrompt.
    const [, request] = respond.mock.calls[0] as unknown as [
      typeof CALLER,
      { envelope: { expectedRuntimeFence: number }; answers: typeof answers }
    ]
    expect(request.envelope.expectedRuntimeFence).toBe(9)
    expect(request.answers).toEqual(answers)
  })

  it('maps already-resolved and stale refusals to safe typed errors', async () => {
    const resolvedHost = makeHost(vi.fn(async () => refusal('agent_session_already_resolved')))
    const onStale = vi.fn()
    await expect(
      respondToVoiceProviderPrompt({
        call: CALL,
        prompt: APPROVAL,
        params: {
          callId: 'call-1',
          kind: 'approval',
          itemId: 'approval-1',
          expectedRevision: 2,
          optionId: 'allow'
        },
        host: resolvedHost,
        caller: CALLER,
        fence: 7,
        onResolved: vi.fn(),
        onStale
      })
    ).rejects.toMatchObject({ code: 'voice_prompt_not_pending' })
    expect(onStale).toHaveBeenCalledTimes(1)

    const staleHost = makeHost(vi.fn(async () => refusal('agent_session_item_revision_stale')))
    await expect(
      respondToVoiceProviderPrompt({
        call: CALL,
        prompt: APPROVAL,
        params: {
          callId: 'call-1',
          kind: 'approval',
          itemId: 'approval-1',
          expectedRevision: 2,
          optionId: 'allow'
        },
        host: staleHost,
        caller: CALLER,
        fence: 7,
        onResolved: vi.fn(),
        onStale: vi.fn()
      })
    ).rejects.toMatchObject({ code: 'voice_prompt_stale' })

    const failedHost = makeHost(vi.fn(async () => refusal('agent_session_operation_conflict')))
    await expect(
      respondToVoiceProviderPrompt({
        call: CALL,
        prompt: APPROVAL,
        params: {
          callId: 'call-1',
          kind: 'approval',
          itemId: 'approval-1',
          expectedRevision: 2,
          optionId: 'allow'
        },
        host: failedHost,
        caller: CALLER,
        fence: 7,
        onResolved: vi.fn(),
        onStale: vi.fn()
      })
    ).rejects.toMatchObject({ code: 'voice_prompt_failed' })

    const thrownHost = makeHost(
      vi.fn(async () => {
        throw new Error('secret args')
      })
    )
    await expect(
      respondToVoiceProviderPrompt({
        call: CALL,
        prompt: APPROVAL,
        params: {
          callId: 'call-1',
          kind: 'approval',
          itemId: 'approval-1',
          expectedRevision: 2,
          optionId: 'allow'
        },
        host: thrownHost,
        caller: CALLER,
        fence: 7,
        onResolved: vi.fn(),
        onStale: vi.fn()
      })
    ).rejects.toMatchObject({
      code: 'voice_prompt_failed',
      message: 'Could not send your answer. Please try again.'
    })
  })
})

describe('respondToCallProviderPrompt', () => {
  it('validates active call and prompt state, then clears the prompt watcher on success', async () => {
    const store = VoiceCallStore.open(':memory:')
    store.createCall(CALL)
    const hostState: { emit: ((event: unknown) => void) | null } = { emit: null }
    const hostMock = {
      subscribe: vi.fn(async (input: { emit: (event: AgentSessionSubscribeEvent) => void }) => {
        hostState.emit = (event) => {
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests only emit complete subscription events through this sink.
          input.emit(event as AgentSessionSubscribeEvent)
        }
        return vi.fn()
      }),
      respondToPrompt: vi.fn(async () => okResult())
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake host implements the watcher subscribe boundary and respondToPrompt.
    const host = hostMock as unknown as StructuredAgentSessionHost
    const events: Extract<VoiceCallServerEvent, { type: 'provider_prompt' }>[] = []
    const watcher = new VoiceProviderPromptWatcher({
      emit: (_callId, event) => events.push(event),
      requireHost: async () => host
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: runtime is only passed through to the injected host lookup.
    watcher.startCall(CALL, {} as OrcaRuntimeService)
    await Promise.resolve()
    hostState.emit?.({
      type: 'snapshot',
      sessionId: SESSION,
      fence: 1,
      page: {
        items: [
          {
            itemId: 'approval-1',
            revision: 2,
            sequence: 1,
            observedAt: 1,
            body: {
              kind: 'approval',
              title: 'Run shell command',
              detail: 'git status',
              options: [
                { id: 'allow', label: 'Allow', intent: 'allow_once' },
                { id: 'deny', label: 'Deny', intent: 'reject_once' }
              ],
              resolution: {
                state: 'pending',
                selectedOptionId: null,
                resolvedBy: null,
                resolvedAt: null
              }
            }
          }
        ]
      }
    })
    expect(watcher.getPrompts('call-1')).toHaveLength(1)

    const params: VoiceProviderPromptRespondParams = {
      callId: 'call-1',
      kind: 'approval',
      itemId: 'approval-1',
      expectedRevision: 2,
      optionId: 'allow'
    }
    await expect(
      respondToCallProviderPrompt({ store, watcher, runtime: null, params, caller: CALLER, host })
    ).resolves.toEqual({ ok: true })
    expect(watcher.getPrompts('call-1')).toEqual([])
    expect(events.at(-1)).toMatchObject({ type: 'provider_prompt', prompt: null, prompts: [] })

    await expect(
      respondToCallProviderPrompt({ store, watcher, runtime: null, params, caller: CALLER, host })
    ).rejects.toMatchObject({ code: 'voice_prompt_not_pending' })

    store.finishCall('call-1', {
      endReason: 'user_hangup',
      endedAt: 10,
      durationMs: 10,
      estimatedCostCny: 0
    })
    await expect(
      respondToCallProviderPrompt({ store, watcher, runtime: null, params, caller: CALLER, host })
    ).rejects.toMatchObject({ code: 'voice_call_not_active' })
    watcher.dispose()
    store.dispose()
  })

  it('rejects stale revisions and missing calls with typed errors', async () => {
    const store = VoiceCallStore.open(':memory:')
    const watcher = new VoiceProviderPromptWatcher({ emit: () => {} })
    const host = makeHost(vi.fn(async () => okResult()))
    const params: VoiceProviderPromptRespondParams = {
      callId: 'missing',
      kind: 'approval',
      itemId: 'approval-1',
      expectedRevision: 2,
      optionId: 'allow'
    }
    await expect(
      respondToCallProviderPrompt({ store, watcher, runtime: null, params, caller: CALLER, host })
    ).rejects.toMatchObject({ code: 'voice_call_not_found' })
    store.createCall(CALL)
    await expect(
      respondToCallProviderPrompt({
        store,
        watcher,
        runtime: null,
        params: { ...params, callId: 'call-1' },
        caller: CALLER,
        host
      })
    ).rejects.toMatchObject({ code: 'voice_prompt_not_pending' })
    watcher.dispose()
    store.dispose()
  })
})

it('VoiceCallError messages stay safe for prompt failures', () => {
  expect(new VoiceCallError('voice_prompt_stale').message).toContain('changed')
})
