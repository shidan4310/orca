// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { DEFAULT_REALTIME_VOICE_SETTINGS } from '../../../../../shared/realtime-voice/voice-settings'
import { useAppStore } from '@/store'
import { BotVoiceSettingsGroup, BotVoiceSettingsSection } from './BotVoiceSettingsSection'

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

function voiceSettings(enabled: boolean): GlobalSettings {
  return {
    ...getDefaultSettings('/tmp'),
    realtimeVoice: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled }
  }
}

function setGlobalEnabled(enabled: boolean): void {
  act(() => {
    useAppStore.setState({ settings: voiceSettings(enabled) })
  })
}

function switchState(view: ReturnType<typeof render>): string | null {
  return view.getByRole('switch', { name: 'Voice calls' }).getAttribute('aria-checked')
}

describe('BotVoiceSettingsSection voice switch', () => {
  beforeEach(() => {
    useAppStore.setState({ settings: null })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('shows the global default without an override and saves an explicit enable', () => {
    setGlobalEnabled(false)
    const update = vi.fn(async () => null)
    const view = render(<BotVoiceSettingsSection bot={BOT} update={update} />)
    expect(switchState(view)).toBe('false')

    fireEvent.click(view.getByRole('switch', { name: 'Voice calls' }))
    expect(update).toHaveBeenCalledWith({ realtimeVoice: { enabled: true } })

    setGlobalEnabled(true)
    view.rerender(<BotVoiceSettingsSection bot={BOT} update={update} />)
    expect(switchState(view)).toBe('true')

    fireEvent.click(view.getByRole('switch', { name: 'Voice calls' }))
    expect(update).toHaveBeenLastCalledWith({ realtimeVoice: { enabled: false } })
  })

  it('keeps the root row switch aligned with explicit per-bot overrides', () => {
    setGlobalEnabled(false)
    const update = vi.fn(async () => null)
    const open = vi.fn()
    const view = render(<BotVoiceSettingsGroup bot={BOT} update={update} open={open} />)
    expect(switchState(view)).toBe('false')
    expect(view.getByText('Off')).toBeTruthy()

    fireEvent.click(view.getByRole('switch', { name: 'Voice calls' }))
    expect(update).toHaveBeenCalledWith({ realtimeVoice: { enabled: true } })
    expect(open).not.toHaveBeenCalled()

    view.rerender(
      <BotVoiceSettingsGroup
        bot={{ ...BOT, realtimeVoice: { enabled: true, maxCostCny: 10 } }}
        update={update}
        open={open}
      />
    )
    expect(switchState(view)).toBe('true')
    expect(view.getByText('On')).toBeTruthy()
  })
})
