// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { DEFAULT_REALTIME_VOICE_SETTINGS } from '../../../../shared/realtime-voice/voice-settings'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { INITIAL_VOICE_CALL_UI_STATE, type VoiceCallUiState } from './voice-call-types'

const mocks = vi.hoisted(() => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every test assigns a complete state before rendering.
  state: null as unknown as VoiceCallUiState,
  startCall: vi.fn()
}))

vi.mock('./voice-call-client-instance', () => ({
  getVoiceCallClient: () => ({ startCall: mocks.startCall }),
  useVoiceCallState: () => mocks.state
}))

import { VoiceCallButton } from './VoiceCallButton'

const BOT: Bot = {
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
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}

function settings(enabled: boolean): GlobalSettings {
  return {
    ...getDefaultSettings('/tmp'),
    realtimeVoice: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled }
  }
}

function setGlobalEnabled(enabled: boolean): void {
  act(() => useAppStore.setState({ settings: settings(enabled) }))
}

describe('VoiceCallButton gating', () => {
  beforeEach(() => {
    mocks.state = { ...INITIAL_VOICE_CALL_UI_STATE }
    vi.stubGlobal('api', { platform: { get: () => ({ platform: 'darwin' }) } })
    useAppStore.setState({ settings: settings(true) })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(useAppStore.getInitialState(), true)
    vi.unstubAllGlobals()
  })

  it('follows the global switch when the bot has no override and reacts to settings writes', () => {
    const view = render(
      <TooltipProvider>
        <VoiceCallButton bot={BOT} />
      </TooltipProvider>
    )
    expect(view.getByRole('button', { name: 'Voice call' })).toBeTruthy()
    setGlobalEnabled(false)
    expect(view.queryByRole('button', { name: 'Voice call' })).toBeNull()
    setGlobalEnabled(true)
    expect(view.getByRole('button', { name: 'Voice call' })).toBeTruthy()
  })

  it('shows an explicit per-bot enable even when the global default is off', () => {
    setGlobalEnabled(false)
    const enabledBot: Bot = {
      ...BOT,
      realtimeVoice: { enabled: true, maxCostCny: 10 }
    }
    const view = render(
      <TooltipProvider>
        <VoiceCallButton bot={enabledBot} />
      </TooltipProvider>
    )
    expect(view.getByRole('button', { name: 'Voice call' })).toBeTruthy()

    act(() => {
      useAppStore.setState({ settings: settings(false) })
    })
    view.rerender(
      <TooltipProvider>
        <VoiceCallButton bot={{ ...enabledBot }} />
      </TooltipProvider>
    )
    expect(view.getByRole('button', { name: 'Voice call' })).toBeTruthy()

    view.rerender(
      <TooltipProvider>
        <VoiceCallButton bot={{ ...BOT, realtimeVoice: { enabled: false } }} />
      </TooltipProvider>
    )
    expect(view.queryByRole('button', { name: 'Voice call' })).toBeNull()
  })

  it('hides only for ineligible bots and disables the button during a call', () => {
    const view = render(
      <TooltipProvider>
        <VoiceCallButton bot={{ ...BOT, paused: true }} />
      </TooltipProvider>
    )
    expect(view.queryByRole('button', { name: 'Voice call' })).toBeNull()

    view.rerender(
      <TooltipProvider>
        {/* oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: simulates a future non-local bot record before BotSchema widens hostId. */}
        <VoiceCallButton bot={{ ...BOT, hostId: 'runtime:paired' } as unknown as Bot} />
      </TooltipProvider>
    )
    expect(view.queryByRole('button', { name: 'Voice call' })).toBeNull()

    mocks.state = { ...INITIAL_VOICE_CALL_UI_STATE, status: 'active' }
    view.rerender(
      <TooltipProvider>
        <VoiceCallButton bot={BOT} />
      </TooltipProvider>
    )
    expect(view.getByRole('button', { name: 'Voice call' }).hasAttribute('disabled')).toBe(true)
  })
})
