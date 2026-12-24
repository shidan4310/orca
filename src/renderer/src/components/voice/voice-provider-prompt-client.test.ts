import { describe, expect, it, vi } from 'vitest'
import type { VoiceProviderPrompt } from '../../../../shared/realtime-voice/voice-provider-prompt'
import type { VoiceCallRpc, VoiceCallUiState } from './voice-call-types'
import { INITIAL_VOICE_CALL_UI_STATE } from './voice-call-types'
import { VoiceProviderPromptClient } from './voice-provider-prompt-client'

function approval(): VoiceProviderPrompt {
  return {
    kind: 'approval',
    callId: 'call-1',
    itemId: 'approval-1',
    revision: 2,
    delegationId: 'del-1',
    status: 'pending',
    title: 'Run shell command',
    detail: 'git status',
    options: [
      { id: 'allow', label: 'Allow' },
      { id: 'deny', label: 'Deny' }
    ]
  }
}

function question(): VoiceProviderPrompt {
  return {
    kind: 'question',
    callId: 'call-1',
    itemId: 'question-1',
    revision: 1,
    delegationId: 'del-1',
    status: 'pending',
    question: 'Which branch?',
    options: [{ id: 'main', label: 'main' }]
  }
}

function setup(options: { respond?: ReturnType<typeof vi.fn> } = {}) {
  let state: VoiceCallUiState = {
    ...INITIAL_VOICE_CALL_UI_STATE,
    status: 'active',
    call: {
      callId: 'call-1',
      botId: 'bot-1',
      hostId: 'local',
      origin: 'macos-desktop',
      voiceSessionId: 'session-1',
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
  }
  const respondProviderPrompt = options.respond ?? vi.fn(async () => ({ ok: true as const }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the prompt client calls only respondProviderPrompt on the RPC.
  const rpc = { respondProviderPrompt } as unknown as VoiceCallRpc
  const client = new VoiceProviderPromptClient({
    getState: () => state,
    setState: (patch) => {
      state = { ...state, ...patch }
    },
    currentCallId: () => 'call-1',
    rpc
  })
  return {
    client,
    state: () => state,
    respondProviderPrompt,
    setState: (patch: Partial<VoiceCallUiState>) => {
      state = { ...state, ...patch }
    }
  }
}

describe('VoiceProviderPromptClient', () => {
  it('applies prompt snapshots, filters malformed entries, and clears stale in-flight/error state', () => {
    const { client, state } = setup()
    const prompt = approval()
    client.applyPrompts([prompt])
    expect(state().providerPrompts).toEqual([prompt])
    client.applyPrompts([{ ...prompt, options: 'bad' }, question()])
    expect(state().providerPrompts.map((entry) => entry.itemId)).toEqual(['question-1'])
    client.applyPrompts(question())
    expect(state().providerPrompts).toHaveLength(1)
    client.applyPrompts([])
    expect(state().providerPrompts).toEqual([])
    expect(state().promptInFlight).toBeNull()
    expect(state().promptError).toBeNull()
  })

  it('sends approval and question responses, disables while in flight, and surfaces retryable errors', async () => {
    const deferred = Promise.withResolvers<{ ok: true }>()
    const respond = vi.fn(() => deferred.promise)
    const { client, state, setState } = setup({ respond })
    const prompt = approval()
    client.applyPrompts([prompt])

    const sending = client.respond(prompt, { kind: 'approval', optionId: 'allow' })
    expect(state().promptInFlight).toEqual({
      itemId: 'approval-1',
      revision: 2,
      kind: 'approval',
      optionId: 'allow'
    })
    expect(state().promptError).toBeNull()
    await client.respond(prompt, { kind: 'approval', optionId: 'deny' })
    expect(respond).toHaveBeenCalledTimes(1)
    expect(respond).toHaveBeenCalledWith('call-1', {
      itemId: 'approval-1',
      expectedRevision: 2,
      kind: 'approval',
      optionId: 'allow'
    })
    deferred.resolve({ ok: true })
    await sending
    expect(state().promptInFlight).toBeNull()
    expect(state().providerPrompts).toEqual([prompt])

    const failing = vi.fn(async () => {
      throw Object.assign(new Error('nope'), { code: 'voice_prompt_stale' })
    })
    const second = setup({ respond: failing })
    second.client.applyPrompts([prompt])
    await second.client.respond(prompt, { kind: 'approval', optionId: 'allow' })
    expect(second.state().providerPrompts).toEqual([prompt])
    expect(second.state().promptInFlight).toBeNull()
    expect(second.state().promptError).toEqual({
      itemId: 'approval-1',
      revision: 2,
      kind: 'approval',
      code: 'voice_prompt_stale'
    })

    // Retry clears the error and can answer once the prompt changes revision.
    const q = question()
    second.setState({ providerPrompts: [q] })
    second.client.applyPrompts([q])
    expect(second.state().promptError).toBeNull()
    await second.client.respond(q, {
      kind: 'question',
      answers: [{ questionId: 'q1', optionIds: ['main'] }]
    })
    expect(second.respondProviderPrompt).toHaveBeenLastCalledWith('call-1', {
      itemId: 'question-1',
      expectedRevision: 1,
      kind: 'question',
      answers: [{ questionId: 'q1', optionIds: ['main'] }]
    })

    setState({ providerPrompts: [prompt] })
    client.reset()
    expect(state().providerPrompts).toEqual([])
    expect(state().promptInFlight).toBeNull()
    expect(state().promptError).toBeNull()
  })

  it('ignores responses when the call is inactive or the prompt is gone', async () => {
    const { client, respondProviderPrompt, setState } = setup()
    const prompt = approval()
    client.applyPrompts([prompt])
    setState({ status: 'ended' })
    await client.respond(prompt, { kind: 'approval', optionId: 'allow' })
    expect(respondProviderPrompt).not.toHaveBeenCalled()
    setState({ status: 'active', providerPrompts: [question()] })
    await client.respond(prompt, { kind: 'approval', optionId: 'allow' })
    expect(respondProviderPrompt).not.toHaveBeenCalled()
  })
})
