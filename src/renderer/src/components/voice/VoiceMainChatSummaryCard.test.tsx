// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { VoiceCallSummary } from '../../../../shared/realtime-voice/voice-call-summary'

const mocks = vi.hoisted(
  (): {
    calls: VoiceCallSummary[]
    hookBotIds: (string | null)[]
    openBotSession: ReturnType<typeof vi.fn>
  } => ({
    calls: [],
    hookBotIds: [],
    openBotSession: vi.fn()
  })
)

vi.mock('./voice-bot-call-summaries', () => ({
  useVoiceBotCallSummaries: (botId: string | null) => {
    mocks.hookBotIds.push(botId)
    return mocks.calls
  }
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotSession: mocks.openBotSession
}))

import { VoiceMainChatSummaryCard } from './VoiceMainChatSummaryCard'

function bot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-1',
    name: 'Atlas',
    hostId: 'local',
    folder: 'atlas',
    folderWorkspaceId: 'fw-1',
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'main-session',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function summary(overrides: Partial<VoiceCallSummary> = {}): VoiceCallSummary {
  return {
    callId: 'call-1',
    botId: 'bot-1',
    voiceSessionId: 'voice-session-1',
    startedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    endedAt: null,
    durationMs: 65_000,
    state: 'active',
    endReason: null,
    estimatedCostCny: 0.25,
    delegation: {
      delegationId: 'del-1',
      objective: 'Build a calculator webpage',
      status: 'running',
      latestUpdate: 'Using tool: bash',
      updatedAt: 1_700_000_010_000
    },
    latestTranscript: null,
    ...overrides
  }
}

afterEach(() => {
  cleanup()
  mocks.calls = []
  mocks.hookBotIds = []
  mocks.openBotSession.mockReset()
})

describe('VoiceMainChatSummaryCard', () => {
  it('renders active call metadata and delegation progress and opens the voice thread', () => {
    const mainBot = bot()
    mocks.calls = [summary()]
    const view = render(<VoiceMainChatSummaryCard bot={mainBot} sessionId="main-session" />)
    expect(view.getByText('Voice calls')).toBeTruthy()
    expect(view.getByText('Ongoing')).toBeTruthy()
    expect(view.getByText('Build a calculator webpage')).toBeTruthy()
    expect(view.getByText('Using tool: bash')).toBeTruthy()
    expect(view.getByText('Delegated task running')).toBeTruthy()
    expect(view.getByText('Duration 1:05')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'View voice call thread' }))
    expect(mocks.openBotSession).toHaveBeenCalledWith(mainBot, 'voice-session-1')
    expect(mocks.hookBotIds).toEqual(['bot-1'])
  })

  it('shows background continuation after call end and completed or failed results', () => {
    const mainBot = bot()
    mocks.calls = [
      summary({
        endedAt: 1_700_000_100_000,
        durationMs: 100_000,
        state: 'ended',
        endReason: 'user_hangup',
        delegation: {
          delegationId: 'del-1',
          objective: 'Build a calculator webpage',
          status: 'running',
          latestUpdate: 'Using tool: write',
          updatedAt: 1_700_000_090_000
        }
      })
    ]
    const view = render(<VoiceMainChatSummaryCard bot={mainBot} sessionId="main-session" />)
    expect(view.getByText('Background work continuing')).toBeTruthy()
    expect(view.getByText('Delegated task continuing in background')).toBeTruthy()

    mocks.calls = [
      summary({
        endedAt: 1_700_000_100_000,
        state: 'ended',
        delegation: {
          delegationId: 'del-1',
          objective: 'Build a calculator webpage',
          status: 'completed',
          latestUpdate: 'Calculator is ready at calculator.html',
          updatedAt: 1_700_000_090_000
        }
      })
    ]
    view.rerender(<VoiceMainChatSummaryCard bot={mainBot} sessionId="main-session" />)
    expect(view.getByText('Ended')).toBeTruthy()
    expect(view.getByText('Calculator is ready at calculator.html')).toBeTruthy()
    expect(view.getByText('Delegated task completed')).toBeTruthy()

    mocks.calls = [
      summary({
        endedAt: 1_700_000_100_000,
        state: 'ended',
        delegation: {
          delegationId: 'del-1',
          objective: 'Build a calculator webpage',
          status: 'failed',
          latestUpdate: 'Task failed',
          updatedAt: 1_700_000_090_000
        }
      })
    ]
    view.rerender(<VoiceMainChatSummaryCard bot={mainBot} sessionId="main-session" />)
    expect(view.getByText('Delegated task failed')).toBeTruthy()
  })

  it('collapses earlier calls and expands them on demand', () => {
    mocks.calls = [
      summary({ callId: 'call-1', voiceSessionId: 'voice-1', delegation: null }),
      summary({ callId: 'call-2', voiceSessionId: 'voice-2', delegation: null }),
      summary({ callId: 'call-3', voiceSessionId: 'voice-3', delegation: null })
    ]
    const view = render(<VoiceMainChatSummaryCard bot={bot()} sessionId="main-session" />)
    expect(view.getByText('3 recent calls')).toBeTruthy()
    expect(view.queryByText('Voice call · 3')).toBeNull()
    const toggle = view.getByRole('button', { name: 'Show 2 earlier calls' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(view.getByRole('button', { name: 'Hide earlier calls' })).toBeTruthy()
    expect(view.getAllByRole('button', { name: 'View voice call thread' })).toHaveLength(3)
  })

  it('stays hidden for normal chats, non-main sessions, remote bots, and bots without calls', () => {
    const mainBot = bot()
    mocks.calls = [summary()]
    const view = render(<VoiceMainChatSummaryCard bot={mainBot} sessionId="other-session" />)
    expect(view.container.innerHTML).toBe('')
    expect(mocks.hookBotIds).toEqual([null])

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: simulates a future remote bot record before BotSchema widens hostId.
    const remoteBot = { ...mainBot, hostId: 'runtime:paired' } as unknown as Bot
    view.rerender(<VoiceMainChatSummaryCard bot={remoteBot} sessionId="main-session" />)
    expect(view.container.innerHTML).toBe('')
    expect(mocks.hookBotIds).toEqual([null, null])

    mocks.calls = []
    view.rerender(<VoiceMainChatSummaryCard bot={mainBot} sessionId="main-session" />)
    expect(view.container.innerHTML).toBe('')
  })
})
