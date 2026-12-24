import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeTestStores, createStore, testState } from '../../persistence/persistence-test-harness'
import type { Bot } from '../../../shared/bot-types'
import { DEFAULT_REALTIME_VOICE_SETTINGS } from '../../../shared/realtime-voice/voice-settings'
import { handleSettingsSet } from './settings-set-handler'

vi.mock('electron', () => ({ nativeTheme: {} }))
vi.mock('./settings-update-side-effects', () => ({
  applySettingsUpdateSideEffects: async () => {}
}))

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'realtime-voice-settings-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

it('persists global realtime voice switch changes across reopen', async () => {
  const event = { sender: { id: 7 } }
  const store = createStore()
  const disabled = await handleSettingsSet(store, undefined, event, {
    realtimeVoice: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled: false }
  })
  expect(disabled.result.realtimeVoice?.enabled).toBe(false)
  await store.flushPendingOrThrowAsync()
  await closeTestStores()

  const reopened = createStore()
  expect(reopened.getSettings().realtimeVoice?.enabled).toBe(false)
  const enabled = await handleSettingsSet(reopened, undefined, event, {
    realtimeVoice: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled: true }
  })
  expect(enabled.result.realtimeVoice?.enabled).toBe(true)
  await reopened.flushPendingOrThrowAsync()
  await closeTestStores()

  expect(createStore().getSettings().realtimeVoice?.enabled).toBe(true)
})

it('persists an explicit per-bot voice override across reopen', async () => {
  const store = createStore()
  const bot: Bot = {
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
    realtimeVoice: { enabled: true, maxCostCny: 10 },
    createdAt: 1,
    updatedAt: 1
  }
  store.saveBot(bot)
  await store.flushPendingOrThrowAsync()
  await closeTestStores()

  const reopened = createStore()
  expect(reopened.getBots().find((entry) => entry.id === 'bot-1')).toMatchObject({
    id: 'bot-1',
    realtimeVoice: { enabled: true, maxCostCny: 10 }
  })
})
