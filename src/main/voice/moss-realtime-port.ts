import {
  MOSS_REALTIME_MODEL,
  type VoiceCallState
} from '../../shared/realtime-voice/voice-call-types'

export const MOSS_RTC_PROTOCOL_VERSION = 'moss-live-rtc-v1'
export const MOSS_RTC_AUDIO_PROTOCOL = 'rtp-opus'

export type MossRealtimeProtocol = {
  version: string
  audio: string
  data_channel_profile?: string
  trickle_ice?: boolean
  max_connection_seconds?: number
}

export type MossRealtimeGrant = {
  protocol: MossRealtimeProtocol
  connect_credential: string
  rtc_configuration: Record<string, unknown>
  expires_in?: number
  pending_control_credential?: string
}

export type MossGrantRequest = {
  botId: string
  voiceSessionId: string
  model: string
  userId?: string
}

export type MossSessionGrantResult = {
  grant: MossRealtimeGrant
  model: string
  expiresAt: number | null
}

export type MossPortCreateGrantInput = MossGrantRequest & { apiKey: string }

export type MossPortResumeGrantInput = {
  apiKey: string
  mossSessionId: string
  controlCredential: string
  userId?: string
}

export type MossPortEndSessionInput = {
  mossSessionId: string
  controlCredential: string
}

export type MossRealtimePort = {
  createSessionGrant(input: MossPortCreateGrantInput): Promise<MossSessionGrantResult>
  createResumeGrant(input: MossPortResumeGrantInput): Promise<MossSessionGrantResult>
  endSession(input: MossPortEndSessionInput): Promise<{ closed: boolean }>
}

export type MossRealtimeErrorOptions = {
  status?: number | null
  retryable?: boolean
  retryAfterMs?: number | null
}

/** Provider errors never carry API keys, grant credentials or control credentials in their message. */
export class MossRealtimeError extends Error {
  readonly code: string
  readonly status: number | null
  readonly retryable: boolean
  readonly retryAfterMs: number | null

  constructor(code: string, message: string, options: MossRealtimeErrorOptions = {}) {
    super(message)
    this.name = 'MossRealtimeError'
    this.code = code
    this.status = options.status ?? null
    this.retryable = options.retryable ?? false
    this.retryAfterMs = options.retryAfterMs ?? null
  }
}

export type MossClientTool = {
  type: 'function'
  name: string
  description?: string
  parameters?: Record<string, unknown>
}

export type MossNormalizedRealtimeEvent =
  | {
      kind: 'transcript'
      speaker: 'user' | 'assistant'
      text: string
      final: boolean
      delegationId?: string
      itemId?: string
    }
  | {
      kind: 'interruption'
      runId?: string
      turnId?: string
    }
  | {
      kind: 'usage'
      audioDurationMs: number
      videoDurationMs?: number
      webSearchCount?: number
      mossSessionId?: string
    }
  | {
      kind: 'delegation'
      event: 'created' | 'cancelled'
      delegationId: string
      objective?: string
      purpose?: string
      target?: string
    }
  | {
      kind: 'state'
      state: VoiceCallState
      reason?: string
    }
  | {
      kind: 'error'
      code: string
      message?: string
      retryable?: boolean
    }

export type MossRawRealtimeEvent = {
  kind?: string
  action?: string
  data?: unknown
  at?: number
  bytes?: number
  reason?: string
  code?: string | number
}

export function defaultMossModel(model: string | undefined): string {
  const trimmed = model?.trim()
  return trimmed ? trimmed : MOSS_REALTIME_MODEL
}
