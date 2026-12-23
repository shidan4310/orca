// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoicePendingAction } from '../../../../shared/realtime-voice/voice-call-types'
import { VoicePendingActionCard } from './VoicePendingActionCard'

afterEach(() => {
  cleanup()
})

function buttonDisabled(button: HTMLElement): boolean {
  return button instanceof HTMLButtonElement && button.disabled
}

function action(overrides: Partial<VoicePendingAction> = {}): VoicePendingAction {
  return {
    id: 'pending-1',
    callId: 'call-1',
    botId: 'bot-1',
    voiceSessionId: 'voice-session-1',
    turnId: null,
    kind: 'files.write',
    risk: 'mutate',
    summary: 'Write notes.md',
    argsDigest: 'sha256:secret-digest',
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

describe('VoicePendingActionCard', () => {
  it('shows the readback summary, tier, and voice-only instructions without approve buttons', () => {
    const onDecide = vi.fn()
    const view = render(
      <VoicePendingActionCard action={action()} nowMs={10_000} onDecide={onDecide} />
    )
    expect(view.getByText('Write notes.md')).toBeTruthy()
    expect(view.getByText('Needs confirmation')).toBeTruthy()
    expect(view.getByText('Voice confirmation')).toBeTruthy()
    expect(view.getByText(/Waiting for voice confirmation/)).toBeTruthy()
    expect(view.getByText(/确认/)).toBeTruthy()
    expect(view.getByText('Expires in 15s')).toBeTruthy()
    expect(view.queryByRole('button', { name: /确认执行|Confirm/ })).toBeNull()
    expect(view.queryByRole('button', { name: /取消|Cancel/ })).toBeNull()
    expect(view.queryByText(/secret-digest/)).toBeNull()
    view.rerender(<VoicePendingActionCard action={action()} nowMs={20_000} onDecide={onDecide} />)
    expect(view.getByText('Expires in 5s')).toBeTruthy()
    view.rerender(<VoicePendingActionCard action={action()} nowMs={30_000} onDecide={onDecide} />)
    expect(view.getByText('Expired')).toBeTruthy()
    expect(onDecide).not.toHaveBeenCalled()
  })

  it('shows Confirm and Cancel buttons only for UI-tier destructive actions and disables while busy', () => {
    const onDecide = vi.fn()
    const ui = action({
      requiredSource: 'ui',
      risk: 'destructive',
      summary: 'Delete old worktree'
    })
    const view = render(<VoicePendingActionCard action={ui} nowMs={10_000} onDecide={onDecide} />)
    expect(view.getByText('Destructive')).toBeTruthy()
    expect(view.getByText('Screen confirmation')).toBeTruthy()
    expect(view.getByText(/Voice alone cannot approve this/)).toBeTruthy()
    const confirm = view.getByRole('button', { name: /确认执行/ })
    const cancel = view.getByRole('button', { name: /取消/ })
    fireEvent.click(confirm)
    fireEvent.click(cancel)
    expect(onDecide).toHaveBeenNthCalledWith(1, 'approved')
    expect(onDecide).toHaveBeenNthCalledWith(2, 'denied')

    view.rerender(
      <VoicePendingActionCard
        action={ui}
        nowMs={10_000}
        busyDecision="approved"
        onDecide={onDecide}
      />
    )
    expect(buttonDisabled(view.getByRole('button', { name: /确认执行/ }))).toBe(true)
    expect(buttonDisabled(view.getByRole('button', { name: /取消/ }))).toBe(true)
  })

  it('shows a readable backend error', () => {
    const view = render(
      <VoicePendingActionCard
        action={action({ requiredSource: 'ui', risk: 'destructive' })}
        nowMs={10_000}
        errorCode="voice_action_expired"
        onDecide={vi.fn()}
      />
    )
    expect(view.getByRole('alert').textContent).toBe(
      'This confirmation expired. The action was not run.'
    )
  })
})
