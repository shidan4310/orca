// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceThreadHistory } from '../../../../shared/realtime-voice/voice-call-types'
import { VoiceThreadView, useVoiceThreadHistory } from './VoiceThreadView'

const rpc = vi.hoisted(() => ({ call: vi.fn() }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: rpc.call }))

afterEach(() => {
  cleanup()
  rpc.call.mockReset()
})

const HISTORY: VoiceThreadHistory = {
  botId: 'bot-1',
  voiceSessionId: 'voice-session-1',
  calls: [
    {
      call: {
        callId: 'call-1',
        botId: 'bot-1',
        hostId: 'local',
        origin: 'macos-desktop',
        voiceSessionId: 'voice-session-1',
        mossSessionId: null,
        state: 'ended',
        caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
        model: 'moss-live-1.1',
        startedAt: 1_000,
        updatedAt: 2_000,
        endedAt: 2_000,
        durationMs: 65_000,
        estimatedCostCny: 0.54,
        endReason: 'user_hangup',
        lastErrorCode: null
      },
      transcript: [
        { callId: 'call-1', seq: 1, at: 1_100, speaker: 'user', text: 'hello there', final: true },
        { callId: 'call-1', seq: 2, at: 1_200, speaker: 'assistant', text: 'hi back', final: true },
        {
          callId: 'call-1',
          seq: 3,
          at: 1_300,
          speaker: 'delegation',
          text: 'Delegated task: inspect build',
          final: true,
          delegationId: 'del-1'
        }
      ],
      pendingActions: [],
      audit: []
    }
  ]
}

function HistoryProbe({ sessionId }: { sessionId: string }) {
  const history = useVoiceThreadHistory('bot-1', sessionId)
  return <span data-testid="history">{history ? history.voiceSessionId : 'none'}</span>
}

describe('VoiceThreadView', () => {
  it('renders call metadata and transcript captions in order', () => {
    const { getByText } = render(<VoiceThreadView history={HISTORY} />)
    expect(getByText('hello there')).toBeTruthy()
    expect(getByText('hi back')).toBeTruthy()
    expect(getByText('Delegation')).toBeTruthy()
    expect(getByText('Delegated task: inspect build')).toBeTruthy()
    expect(getByText('moss-live-1.1 · Ended')).toBeTruthy()
    expect(getByText('≈ CNY 0.54')).toBeTruthy()
    expect(getByText('1:05')).toBeTruthy()
  })

  it('shows an empty transcript state for a call without captions', () => {
    const empty: VoiceThreadHistory = {
      ...HISTORY,
      calls: [{ ...HISTORY.calls[0], transcript: [] }]
    }
    const { getAllByText } = render(<VoiceThreadView history={empty} />)
    expect(getAllByText('No transcript was recorded for this voice call yet.').length).toBe(1)
    expect(getAllByText('No captions were captured for this call.').length).toBe(1)
  })

  it('loads voice history for voice sessions and returns null for normal chats', async () => {
    rpc.call.mockResolvedValueOnce(HISTORY)
    const voice = render(<HistoryProbe sessionId="voice-session-1" />)
    await waitFor(() => expect(voice.getByTestId('history').textContent).toBe('voice-session-1'))
    cleanup()

    rpc.call.mockRejectedValueOnce(new Error('voice_thread_not_found'))
    const normal = render(<HistoryProbe sessionId="normal-chat" />)
    await waitFor(() => expect(normal.getByTestId('history').textContent).toBe('none'))
  })
})
