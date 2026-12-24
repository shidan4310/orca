import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { MOSS_REALTIME_MODEL, type VoiceCallCapSnapshot } from './voice-call-types'

export const REALTIME_VOICE_MIN_DURATION_MINUTES = 1
export const REALTIME_VOICE_MAX_DURATION_MINUTES = 240
export const REALTIME_VOICE_MAX_COST_CNY = 10_000
export const REALTIME_VOICE_MAX_CNY_PER_MINUTE = 1_000

export type RealtimeVoiceSettings = {
  enabled: boolean
  model: string
  defaultMaxDurationMinutes: number
  defaultMaxCostCny: number
  /** Estimated voice-only rate: MOSS-Live-1.1 active audio is documented at ¥0.25/min (5 credits/min); no video in phase 1. */
  cnyPerMinute: number
}

export const DEFAULT_REALTIME_VOICE_SETTINGS: RealtimeVoiceSettings = {
  enabled: true,
  model: MOSS_REALTIME_MODEL,
  defaultMaxDurationMinutes: 15,
  defaultMaxCostCny: 5,
  cnyPerMinute: 0.25
}

export const RealtimeVoiceSettingsSchema = lazyZodSchema(() =>
  z.object({
    enabled: z.boolean(),
    model: z.string().trim().min(1).max(128),
    defaultMaxDurationMinutes: z
      .number()
      .finite()
      .min(REALTIME_VOICE_MIN_DURATION_MINUTES)
      .max(REALTIME_VOICE_MAX_DURATION_MINUTES),
    defaultMaxCostCny: z.number().finite().min(0.01).max(REALTIME_VOICE_MAX_COST_CNY),
    cnyPerMinute: z.number().finite().min(0.0001).max(REALTIME_VOICE_MAX_CNY_PER_MINUTE)
  })
)

function finiteInRange(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number
): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value
    : fallback
}

export function normalizeRealtimeVoiceSettings(
  input: Partial<RealtimeVoiceSettings> | null | undefined
): RealtimeVoiceSettings {
  const raw: Partial<RealtimeVoiceSettings> =
    typeof input === 'object' && input !== null && !Array.isArray(input) ? input : {}
  const model =
    typeof raw.model === 'string' &&
    raw.model.trim().length > 0 &&
    raw.model.length <= 128 &&
    !/[\r\n]/.test(raw.model)
      ? raw.model.trim()
      : DEFAULT_REALTIME_VOICE_SETTINGS.model
  return {
    enabled:
      typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_REALTIME_VOICE_SETTINGS.enabled,
    model,
    defaultMaxDurationMinutes: finiteInRange(
      raw.defaultMaxDurationMinutes,
      REALTIME_VOICE_MIN_DURATION_MINUTES,
      REALTIME_VOICE_MAX_DURATION_MINUTES,
      DEFAULT_REALTIME_VOICE_SETTINGS.defaultMaxDurationMinutes
    ),
    defaultMaxCostCny: finiteInRange(
      raw.defaultMaxCostCny,
      0.01,
      REALTIME_VOICE_MAX_COST_CNY,
      DEFAULT_REALTIME_VOICE_SETTINGS.defaultMaxCostCny
    ),
    cnyPerMinute: finiteInRange(
      raw.cnyPerMinute,
      0.0001,
      REALTIME_VOICE_MAX_CNY_PER_MINUTE,
      DEFAULT_REALTIME_VOICE_SETTINGS.cnyPerMinute
    )
  }
}

export type BotRealtimeVoice = {
  enabled?: boolean
  maxDurationMinutes?: number
  maxCostCny?: number
}

/** Absent fields inherit the global defaults; an explicit enable/disable overrides the global default. */
export const BotRealtimeVoiceSchema = lazyZodSchema(() =>
  z
    .object({
      enabled: z.boolean().optional(),
      maxDurationMinutes: z
        .number()
        .finite()
        .min(REALTIME_VOICE_MIN_DURATION_MINUTES)
        .max(REALTIME_VOICE_MAX_DURATION_MINUTES)
        .optional(),
      maxCostCny: z.number().finite().min(0.01).max(REALTIME_VOICE_MAX_COST_CNY).optional()
    })
    .strict()
)

export type EffectiveRealtimeVoiceConfig = {
  enabled: boolean
  model: string
  caps: VoiceCallCapSnapshot
}

export function resolveRealtimeVoiceEnabled(input: {
  global: Partial<RealtimeVoiceSettings> | null | undefined
  bot?: { realtimeVoice?: BotRealtimeVoice } | null
}): boolean {
  return input.bot?.realtimeVoice?.enabled ?? normalizeRealtimeVoiceSettings(input.global).enabled
}

export function resolveEffectiveRealtimeVoiceConfig(input: {
  global: RealtimeVoiceSettings | undefined
  bot?: { realtimeVoice?: BotRealtimeVoice } | null
}): EffectiveRealtimeVoiceConfig {
  const global = normalizeRealtimeVoiceSettings(input.global)
  const bot = input.bot?.realtimeVoice
  return {
    enabled: resolveRealtimeVoiceEnabled(input),
    model: global.model,
    caps: {
      maxDurationMinutes: bot?.maxDurationMinutes ?? global.defaultMaxDurationMinutes,
      maxCostCny: bot?.maxCostCny ?? global.defaultMaxCostCny,
      cnyPerMinute: global.cnyPerMinute
    }
  }
}

/** Phase 1 voice capture and WebRTC playback live in the desktop renderer. */
export function isRealtimeVoiceSupportedPlatform(platform: string): boolean {
  return platform === 'darwin'
}
