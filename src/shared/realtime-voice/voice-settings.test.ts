import { describe, expect, it } from 'vitest'
import { BotUpdate } from '../rpc-contract/bots-lifecycle-params'
import { applyBotUpdates } from '../rpc-contract/bots-params'
import type { Bot } from '../bot-types'
import {
  BotRealtimeVoiceSchema,
  DEFAULT_REALTIME_VOICE_SETTINGS,
  normalizeRealtimeVoiceSettings,
  resolveEffectiveRealtimeVoiceConfig
} from './voice-settings'
import {
  evaluateVoiceCallCaps,
  estimateVoiceCallCostCny,
  type VoiceCallCapSnapshot
} from './voice-call-types'

const CAPS: VoiceCallCapSnapshot = {
  maxDurationMinutes: 15,
  maxCostCny: 5,
  cnyPerMinute: 0.25
}

describe('realtime voice settings', () => {
  it('normalizes missing and malformed settings back to defaults', () => {
    expect(normalizeRealtimeVoiceSettings(undefined)).toEqual(DEFAULT_REALTIME_VOICE_SETTINGS)
    expect(
      normalizeRealtimeVoiceSettings({
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: malformed persisted settings are simulated for the normalizer.
        enabled: 'yes' as unknown as boolean,
        model: 'bad\nmodel',
        defaultMaxDurationMinutes: 0,
        defaultMaxCostCny: -3,
        cnyPerMinute: 0
      })
    ).toEqual(DEFAULT_REALTIME_VOICE_SETTINGS)
  })

  it('keeps valid persisted overrides', () => {
    expect(
      normalizeRealtimeVoiceSettings({
        enabled: false,
        model: ' moss-live-1.1 ',
        defaultMaxDurationMinutes: 30,
        defaultMaxCostCny: 8.5,
        cnyPerMinute: 0.25
      })
    ).toEqual({
      enabled: false,
      model: 'moss-live-1.1',
      defaultMaxDurationMinutes: 30,
      defaultMaxCostCny: 8.5,
      cnyPerMinute: 0.25
    })
  })

  it('lets an explicit per-bot enable override the global default in either direction', () => {
    expect(
      resolveEffectiveRealtimeVoiceConfig({
        global: DEFAULT_REALTIME_VOICE_SETTINGS,
        bot: {
          realtimeVoice: { maxDurationMinutes: 10, maxCostCny: 2.5 }
        }
      })
    ).toEqual({
      enabled: true,
      model: 'moss-live-1.1',
      caps: { maxDurationMinutes: 10, maxCostCny: 2.5, cnyPerMinute: 0.25 }
    })
    expect(
      resolveEffectiveRealtimeVoiceConfig({
        global: DEFAULT_REALTIME_VOICE_SETTINGS,
        bot: { realtimeVoice: { enabled: false } }
      }).enabled
    ).toBe(false)
    expect(
      resolveEffectiveRealtimeVoiceConfig({
        global: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled: false },
        bot: { realtimeVoice: { enabled: true } }
      }).enabled
    ).toBe(true)
    expect(
      resolveEffectiveRealtimeVoiceConfig({
        global: { ...DEFAULT_REALTIME_VOICE_SETTINGS, enabled: false },
        bot: { realtimeVoice: { maxCostCny: 5 } }
      }).enabled
    ).toBe(false)
  })

  it('accepts bounded per-bot voice fields and refuses invalid ones', () => {
    expect(
      BotRealtimeVoiceSchema.safeParse({ enabled: false, maxDurationMinutes: 30, maxCostCny: 3 })
        .success
    ).toBe(true)
    expect(BotRealtimeVoiceSchema.safeParse({ maxDurationMinutes: 0 }).success).toBe(false)
    expect(BotRealtimeVoiceSchema.safeParse({ maxCostCny: -1 }).success).toBe(false)
    expect(BotRealtimeVoiceSchema.safeParse({ unknown: true }).success).toBe(false)
    expect(
      BotUpdate.safeParse({
        botId: 'bot-1',
        updates: { realtimeVoice: { enabled: false, maxDurationMinutes: 20 } }
      }).success
    ).toBe(true)
    expect(
      BotUpdate.safeParse({
        botId: 'bot-1',
        updates: { realtimeVoice: null }
      }).success
    ).toBe(true)
    expect(
      BotUpdate.safeParse({
        botId: 'bot-1',
        updates: { realtimeVoice: { maxDurationMinutes: 999 } }
      }).success
    ).toBe(false)
  })

  it('applies and clears explicit per-bot voice overrides without touching other bot fields', () => {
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
      createdAt: 1,
      updatedAt: 1
    }
    const enabled = applyBotUpdates(bot, {
      realtimeVoice: { enabled: true, maxCostCny: 10 }
    })
    expect(enabled).toMatchObject({
      id: 'bot-1',
      name: 'Atlas',
      paused: false,
      realtimeVoice: { enabled: true, maxCostCny: 10 }
    })
    expect(applyBotUpdates(enabled, { realtimeVoice: null }).realtimeVoice).toBeUndefined()
    expect(applyBotUpdates(enabled, { name: 'Builder' }).realtimeVoice).toEqual({
      enabled: true,
      maxCostCny: 10
    })
  })

  it('warns at 80% and reaches duration or cost caps independently', () => {
    expect(
      evaluateVoiceCallCaps({
        elapsedMs: 12 * 60_000,
        estimatedCostCny: 1,
        caps: CAPS
      })
    ).toMatchObject({
      status: 'warning',
      reachedCap: null,
      warnings: ['duration']
    })
    expect(
      evaluateVoiceCallCaps({
        elapsedMs: 60_000,
        estimatedCostCny: 4,
        caps: CAPS
      })
    ).toMatchObject({
      status: 'warning',
      reachedCap: null,
      warnings: ['cost']
    })
    expect(
      evaluateVoiceCallCaps({
        elapsedMs: 15 * 60_000,
        estimatedCostCny: 1,
        caps: CAPS
      })
    ).toMatchObject({ status: 'cap_reached', reachedCap: 'duration' })
    expect(
      evaluateVoiceCallCaps({
        elapsedMs: 60_000,
        estimatedCostCny: 5,
        caps: CAPS
      })
    ).toMatchObject({ status: 'cap_reached', reachedCap: 'cost' })
    expect(estimateVoiceCallCostCny(2 * 60_000, CAPS)).toBe(0.5)
  })

  it('does not hit the default CNY 5 cost cap before the default 15-minute duration cap', () => {
    const effective = resolveEffectiveRealtimeVoiceConfig({
      global: DEFAULT_REALTIME_VOICE_SETTINGS
    })
    expect(effective.caps).toEqual({
      maxDurationMinutes: 15,
      maxCostCny: 5,
      cnyPerMinute: 0.25
    })
    const beforeLimit = evaluateVoiceCallCaps({
      elapsedMs: 15 * 60_000 - 1_000,
      estimatedCostCny: estimateVoiceCallCostCny(15 * 60_000 - 1_000, effective.caps),
      caps: effective.caps
    })
    expect(beforeLimit).toMatchObject({
      status: 'warning',
      reachedCap: null,
      warnings: ['duration']
    })
    expect(
      evaluateVoiceCallCaps({
        elapsedMs: 15 * 60_000,
        estimatedCostCny: estimateVoiceCallCostCny(15 * 60_000, effective.caps),
        caps: effective.caps
      })
    ).toMatchObject({ status: 'cap_reached', reachedCap: 'duration' })
    expect(
      evaluateVoiceCallCaps({
        elapsedMs: 20 * 60_000,
        estimatedCostCny: estimateVoiceCallCostCny(20 * 60_000, {
          ...effective.caps,
          maxDurationMinutes: 60
        }),
        caps: { ...effective.caps, maxDurationMinutes: 60 }
      })
    ).toMatchObject({ status: 'cap_reached', reachedCap: 'cost' })
  })
})
