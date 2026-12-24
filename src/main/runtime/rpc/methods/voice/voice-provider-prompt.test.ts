import { describe, expect, it, vi } from 'vitest'
import { InvalidArgumentError } from '../../core'

const service = vi.hoisted(() => ({
  respondProviderPrompt: vi.fn()
}))
vi.mock('../../../../voice/voice-call-service-slot', () => ({
  getVoiceCallService: () => service,
  warmVoiceCallServiceStartup: () => {},
  deleteVoiceCallsForSession: async () => 0,
  deleteVoiceCallsForBot: async () => 0,
  voiceChatOriginsForBot: () => [],
  getVoiceActionGate: () => null
}))

import { VoiceProviderPromptRespond } from '../../../../../shared/rpc-contract/voice/voice-params'
import { VOICE_RPC_METHODS } from './voice'

const method = VOICE_RPC_METHODS.find((entry) => entry.name === 'voice.providerPrompt.respond')!

describe('voice.providerPrompt.respond', () => {
  it('lets only the owner desktop window answer a prompt', async () => {
    service.respondProviderPrompt.mockResolvedValueOnce({ ok: true })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the desktop caller shape.
    const desktop = { caller: { kind: 'desktop' } } as never
    const params = {
      callId: 'call-1',
      kind: 'approval' as const,
      itemId: 'approval-1',
      expectedRevision: 1,
      optionId: 'allow'
    }
    await expect(method.handler(params, desktop)).resolves.toEqual({ ok: true })
    expect(service.respondProviderPrompt).toHaveBeenCalledWith({
      params,
      caller: expect.objectContaining({ callerKey: 'trusted-local:runtime', userClient: 'desktop' })
    })

    for (const ctx of [
      { caller: { kind: 'local-cli' } },
      { caller: { kind: 'paired-device', deviceId: 'phone-1' } },
      { caller: { kind: 'paired-device', deviceId: 'desktop-1', agent: true } },
      { caller: { kind: 'desktop' }, plugin: { key: 'p', name: 'Plugin' } },
      { caller: { kind: 'desktop' }, orchestrationCaller: { agentSessionId: 'voice-session' } }
    ]) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: auth gate reads only caller and plugin shape.
      const handlerCtx = ctx as never
      await expect(method.handler(params, handlerCtx)).rejects.toBeInstanceOf(InvalidArgumentError)
    }
    expect(service.respondProviderPrompt).toHaveBeenCalledTimes(1)
  })

  it('validates strict response fields and rejects client-supplied source', () => {
    const base = {
      callId: 'call-1',
      itemId: 'approval-1',
      expectedRevision: 1
    }
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'approval',
        optionId: 'allow'
      }).success
    ).toBe(true)
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'approval',
        optionId: 'allow',
        source: 'desktop'
      }).success
    ).toBe(false)
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'approval',
        optionId: 'allow',
        answers: [{ questionId: 'q', optionIds: [] }]
      }).success
    ).toBe(false)
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'approval',
        optionId: 'allow',
        feedback: 'x'.repeat(16 * 1024 + 1)
      }).success
    ).toBe(false)
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'question',
        answers: [{ questionId: 'q1', optionIds: ['yes'] }]
      }).success
    ).toBe(true)
    expect(VoiceProviderPromptRespond.safeParse({ ...base, kind: 'question' }).success).toBe(false)
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'question',
        optionId: 'yes',
        answers: [{ questionId: 'q1', optionIds: ['yes'] }]
      }).success
    ).toBe(false)
    expect(
      VoiceProviderPromptRespond.safeParse({
        ...base,
        kind: 'question',
        answers: []
      }).success
    ).toBe(false)
  })
})
