// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceCallUiState } from './voice-call-types'
import { INITIAL_VOICE_CALL_UI_STATE } from './voice-call-types'
import type { VoicePendingAction } from '../../../../shared/realtime-voice/voice-call-types'
import type { VoiceProviderPrompt } from '../../../../shared/realtime-voice/voice-provider-prompt'

const mocks = vi.hoisted(() => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each test sets a complete state before rendering.
  state: null as unknown as VoiceCallUiState,
  decide: vi.fn(),
  respondPrompt: vi.fn()
}))

function buttonDisabled(button: HTMLElement): boolean {
  return button instanceof HTMLButtonElement && button.disabled
}
vi.mock('./voice-call-client-instance', () => ({
  useVoiceCallClient: () => ({
    decidePendingAction: mocks.decide,
    respondToProviderPrompt: mocks.respondPrompt
  }),
  useVoiceCallState: () => mocks.state
}))

import { VoiceCallPanel } from './VoiceCallPanel'

afterEach(() => {
  cleanup()
  mocks.decide.mockReset()
  mocks.respondPrompt.mockReset()
})

function pending(overrides: Partial<VoicePendingAction> = {}): VoicePendingAction {
  return {
    id: 'pending-1',
    callId: 'call-1',
    botId: 'bot-1',
    voiceSessionId: 'voice-session-1',
    turnId: null,
    kind: 'files.write',
    risk: 'mutate',
    summary: 'Write notes.md',
    argsDigest: 'sha256:abc',
    requiredSource: 'voice',
    expiresAt: 25_000,
    status: 'pending',
    decisionSource: null,
    decidedAt: null,
    executedAt: null,
    error: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

function activeState(overrides: Partial<VoiceCallUiState> = {}): VoiceCallUiState {
  return {
    ...INITIAL_VOICE_CALL_UI_STATE,
    status: 'active',
    botId: 'bot-1',
    botName: 'Atlas',
    startedAt: 1_000,
    elapsedMs: 10_000,
    call: {
      callId: 'call-1',
      botId: 'bot-1',
      hostId: 'local',
      origin: 'macos-desktop',
      voiceSessionId: 'voice-session-1',
      mossSessionId: 'moss-1',
      state: 'active',
      caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
      model: 'moss-live-1.1',
      startedAt: 1_000,
      updatedAt: 1_000,
      endedAt: null,
      durationMs: 0,
      estimatedCostCny: 0,
      endReason: null,
      lastErrorCode: null
    },
    ...overrides
  }
}

describe('VoiceCallPanel pending actions', () => {
  it('renders voice-tier pending instructions without screen approval buttons', () => {
    mocks.state = activeState({ pendingAction: pending() })
    const view = render(<VoiceCallPanel />)
    expect(view.getByText('Write notes.md')).toBeTruthy()
    expect(view.getByText(/Waiting for voice confirmation/)).toBeTruthy()
    expect(view.queryByRole('button', { name: /确认执行/ })).toBeNull()
  })

  it('confirms UI-tier actions, disables buttons while in flight, and surfaces errors', () => {
    const ui = pending({
      requiredSource: 'ui',
      risk: 'destructive',
      summary: 'Delete old worktree'
    })
    mocks.state = activeState({ pendingAction: ui })
    const view = render(<VoiceCallPanel />)
    fireEvent.click(view.getByRole('button', { name: /确认执行/ }))
    expect(mocks.decide).toHaveBeenCalledWith('approved')
    view.rerender(<VoiceCallPanel />)

    mocks.state = activeState({ pendingAction: ui, pendingDecision: 'approved' })
    view.rerender(<VoiceCallPanel />)
    expect(buttonDisabled(view.getByRole('button', { name: /确认执行/ }))).toBe(true)
    expect(buttonDisabled(view.getByRole('button', { name: /取消/ }))).toBe(true)

    mocks.state = activeState({
      pendingAction: ui,
      pendingError: 'voice_action_expired'
    })
    view.rerender(<VoiceCallPanel />)
    expect(view.getByRole('alert').textContent).toBe(
      'This confirmation expired. The action was not run.'
    )
  })

  it('hides the pending card when the call ends or unmounts', () => {
    mocks.state = activeState({ pendingAction: pending() })
    const view = render(<VoiceCallPanel />)
    expect(view.getByText('Write notes.md')).toBeTruthy()
    mocks.state = activeState({
      status: 'ended',
      endReason: 'user_hangup',
      pendingAction: pending()
    })
    view.rerender(<VoiceCallPanel />)
    expect(view.queryByText('Write notes.md')).toBeNull()
    view.unmount()
    expect(view.queryByText('Write notes.md')).toBeNull()
  })
})

function providerApproval(): VoiceProviderPrompt {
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
      { id: 'allow', label: 'Allow', intent: 'allow_once' },
      { id: 'deny', label: 'Deny', intent: 'reject_once' }
    ]
  }
}

describe('VoiceCallPanel provider prompts', () => {
  it('renders provider approvals, submits answers, disables while in flight, and shows errors', () => {
    const prompt = providerApproval()
    mocks.state = activeState({ providerPrompts: [prompt] })
    const view = render(<VoiceCallPanel />)
    expect(view.getByText('Run shell command')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Allow' }))
    expect(mocks.respondPrompt).toHaveBeenCalledWith(prompt, {
      kind: 'approval',
      optionId: 'allow'
    })

    mocks.state = activeState({
      providerPrompts: [prompt],
      promptInFlight: { itemId: 'approval-1', revision: 2, kind: 'approval', optionId: 'allow' }
    })
    view.rerender(<VoiceCallPanel />)
    expect(buttonDisabled(view.getByRole('button', { name: /Allow/ }))).toBe(true)
    expect(buttonDisabled(view.getByRole('button', { name: 'Deny' }))).toBe(true)

    mocks.state = activeState({
      providerPrompts: [prompt],
      promptError: {
        itemId: 'approval-1',
        revision: 2,
        kind: 'approval',
        code: 'voice_prompt_stale'
      }
    })
    view.rerender(<VoiceCallPanel />)
    expect(view.getByRole('alert').textContent).toBe(
      'This prompt changed. Review the latest request before answering.'
    )
  })

  it('hides provider prompts while ending, ended, or in error', () => {
    const prompt = providerApproval()
    mocks.state = activeState({ providerPrompts: [prompt] })
    const view = render(<VoiceCallPanel />)
    expect(view.getByText('Run shell command')).toBeTruthy()
    for (const status of ['ending', 'ended', 'error'] as const) {
      mocks.state = activeState({ status, providerPrompts: [prompt] })
      view.rerender(<VoiceCallPanel />)
      expect(view.queryByText('Run shell command')).toBeNull()
    }
    mocks.state = activeState({ providerPrompts: [prompt] })
    view.rerender(<VoiceCallPanel />)
    expect(view.getByText('Run shell command')).toBeTruthy()
    view.unmount()
    expect(view.queryByText('Run shell command')).toBeNull()
  })
})
