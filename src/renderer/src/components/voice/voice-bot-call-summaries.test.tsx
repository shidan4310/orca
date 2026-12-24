// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  VoiceBotCallSummaryList,
  VoiceCallSummary
} from '../../../../shared/realtime-voice/voice-call-summary'
import { INITIAL_VOICE_CALL_UI_STATE, type VoiceCallUiState } from './voice-call-types'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each test assigns a complete state before rendering the hook.
  state: null as unknown as VoiceCallUiState
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: mocks.rpc }))
vi.mock('./voice-call-client-instance', () => ({ useVoiceCallState: () => mocks.state }))

import { useVoiceBotCallSummaries } from './voice-bot-call-summaries'

function summary(callId: string, overrides: Partial<VoiceCallSummary> = {}): VoiceCallSummary {
  return {
    callId,
    botId: 'bot-1',
    voiceSessionId: `voice-${callId}`,
    startedAt: 100,
    updatedAt: 100,
    endedAt: 200,
    durationMs: 100,
    state: 'ended',
    endReason: 'user_hangup',
    estimatedCostCny: 0,
    delegation: null,
    latestTranscript: null,
    ...overrides
  }
}

function response(calls: VoiceCallSummary[]): VoiceBotCallSummaryList {
  return { botId: 'bot-1', calls }
}

afterEach(() => {
  mocks.rpc.mockReset()
  mocks.state = { ...INITIAL_VOICE_CALL_UI_STATE }
})

describe('useVoiceBotCallSummaries', () => {
  it('loads summaries and revalidates on focus and voice call lifecycle changes', async () => {
    mocks.rpc
      .mockResolvedValueOnce(response([summary('call-1')]))
      .mockResolvedValueOnce(
        response([
          summary('call-1', {
            delegation: {
              delegationId: 'del-1',
              objective: 'Build calculator',
              status: 'completed',
              latestUpdate: 'Focus refresh',
              updatedAt: 150
            }
          })
        ])
      )
      .mockResolvedValueOnce(
        response([
          summary('call-1', {
            delegation: {
              delegationId: 'del-1',
              objective: 'Build calculator',
              status: 'completed',
              latestUpdate: 'Lifecycle refresh',
              updatedAt: 250
            }
          })
        ])
      )
    mocks.state = { ...INITIAL_VOICE_CALL_UI_STATE, status: 'active', call: null }
    const { result, rerender } = renderHook(() => useVoiceBotCallSummaries('bot-1'))
    await waitFor(() => expect(result.current.map((call) => call.callId)).toEqual(['call-1']))
    expect(mocks.rpc).toHaveBeenCalledWith({ kind: 'local' }, 'voice.calls.listForBot', {
      botId: 'bot-1',
      limit: 5
    })

    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(result.current[0]?.delegation?.latestUpdate).toBe('Focus refresh'))

    mocks.state = {
      ...INITIAL_VOICE_CALL_UI_STATE,
      status: 'ended',
      endReason: 'user_hangup'
    }
    rerender()
    await waitFor(() =>
      expect(result.current[0]?.delegation?.latestUpdate).toBe('Lifecycle refresh')
    )
  })

  it('drops stale responses when the bot changes and clears without a bot', async () => {
    const deferred = Promise.withResolvers<VoiceBotCallSummaryList>()
    mocks.rpc.mockReturnValueOnce(deferred.promise).mockResolvedValueOnce(response([]))
    const initialProps: { botId: string | null } = { botId: 'bot-old' }
    const { result, rerender } = renderHook(
      ({ botId }: { botId: string | null }) => useVoiceBotCallSummaries(botId),
      { initialProps }
    )
    rerender({ botId: 'bot-new' })
    await waitFor(() => expect(result.current).toEqual([]))
    deferred.resolve(response([summary('old-call')]))
    await act(async () => {
      await Promise.resolve()
    })
    expect(result.current).toEqual([])

    rerender({ botId: null })
    expect(result.current).toEqual([])
  })
})
