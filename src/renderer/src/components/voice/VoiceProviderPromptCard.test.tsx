// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VoiceProviderPrompt } from '../../../../shared/realtime-voice/voice-provider-prompt'
import { VoiceProviderPromptCard } from './VoiceProviderPromptCard'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function buttonDisabled(button: HTMLElement): boolean {
  return button instanceof HTMLButtonElement && button.disabled
}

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
      { id: 'allow', label: 'Allow', intent: 'allow_once' },
      { id: 'deny', label: 'Deny', intent: 'reject_once' }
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

describe('VoiceProviderPromptCard', () => {
  it('renders an approval card, submits an option, disables while in flight, and shows safe errors', () => {
    const onRespond = vi.fn()
    const prompt = approval()
    const view = render(
      <VoiceProviderPromptCard
        prompts={[prompt]}
        inFlight={null}
        error={null}
        onRespond={onRespond}
      />
    )
    expect(view.getByText('Run shell command')).toBeTruthy()
    expect(view.getByRole('region', { name: 'Agent needs your input' })).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Allow' }))
    expect(onRespond).toHaveBeenCalledWith(prompt, { kind: 'approval', optionId: 'allow' })

    view.rerender(
      <VoiceProviderPromptCard
        prompts={[prompt]}
        inFlight={{ itemId: 'approval-1', revision: 2, kind: 'approval', optionId: 'allow' }}
        error={{ itemId: 'approval-1', revision: 2, kind: 'approval', code: 'voice_prompt_failed' }}
        onRespond={onRespond}
      />
    )
    const allow = view.getByRole('button', { name: /Allow/ })
    const deny = view.getByRole('button', { name: 'Deny' })
    expect(buttonDisabled(allow)).toBe(true)
    expect(buttonDisabled(deny)).toBe(true)
    expect(view.getByRole('alert').textContent).toBe(
      'Could not send your answer. Please try again.'
    )
    expect(view.queryByText(/secret/)).toBeNull()
  })

  it('renders a question card and answers through structured question selections', () => {
    vi.useFakeTimers()
    const onRespond = vi.fn()
    const prompt = question()
    const view = render(
      <VoiceProviderPromptCard
        prompts={[prompt]}
        inFlight={null}
        error={null}
        onRespond={onRespond}
      />
    )
    expect(view.getByText('Which branch?')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /main/ }))
    vi.runAllTimers()
    expect(onRespond).toHaveBeenCalledWith(prompt, {
      kind: 'question',
      answers: [{ questionId: 'q1', optionIds: ['main'] }]
    })
  })

  it('shows multiple prompts and error copy for stale or resolved prompts', () => {
    const onRespond = vi.fn()
    const second = question()
    const view = render(
      <VoiceProviderPromptCard
        prompts={[approval(), second]}
        inFlight={null}
        error={{ itemId: 'question-1', revision: 1, kind: 'question', code: 'voice_prompt_stale' }}
        onRespond={onRespond}
      />
    )
    expect(view.getByText('2 waiting')).toBeTruthy()
    expect(view.getByRole('alert').textContent).toBe(
      'This prompt changed. Review the latest request before answering.'
    )
    view.rerender(
      <VoiceProviderPromptCard prompts={[]} inFlight={null} error={null} onRespond={onRespond} />
    )
    expect(view.queryByRole('region')).toBeNull()
  })
})
