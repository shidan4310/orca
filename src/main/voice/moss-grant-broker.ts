import {
  MossRealtimeError,
  defaultMossModel,
  type MossRealtimePort,
  type MossSessionGrantResult
} from './moss-realtime-port'
import type { ResolvedMossApiKey } from './moss-credential-commands'

export type MossGrantBrokerDeps = {
  port: MossRealtimePort
  resolveApiKey: () => Promise<ResolvedMossApiKey | null>
  now?: () => number
}

/** Owns backend API-key resolution and hands the renderer only short-lived MOSS grants. */
export class MossGrantBroker {
  private readonly port: MossRealtimePort
  private readonly resolveApiKey: MossGrantBrokerDeps['resolveApiKey']

  constructor(deps: MossGrantBrokerDeps) {
    this.port = deps.port
    this.resolveApiKey = deps.resolveApiKey
  }

  async hasApiKey(): Promise<boolean> {
    try {
      return (await this.resolveApiKey()) !== null
    } catch {
      return false
    }
  }

  async createSessionGrant(input: {
    botId: string
    voiceSessionId: string
    model?: string
    userId?: string
    signal?: AbortSignal
  }): Promise<MossSessionGrantResult> {
    const resolved = await this.requireApiKey()
    const model = defaultMossModel(input.model)
    try {
      const result = await this.port.createSessionGrant({
        apiKey: resolved.apiKey,
        botId: input.botId,
        voiceSessionId: input.voiceSessionId,
        model,
        userId: input.userId,
        ...(input.signal ? { signal: input.signal } : {})
      })
      return { ...result, model }
    } catch (error) {
      throw sanitizeBrokerError(
        error,
        [resolved.apiKey],
        'moss_grant_failed',
        'MOSS grant request failed'
      )
    }
  }

  async createResumeGrant(input: {
    mossSessionId: string
    controlCredential: string
    userId?: string
  }): Promise<MossSessionGrantResult> {
    const resolved = await this.requireApiKey()
    try {
      return await this.port.createResumeGrant({
        apiKey: resolved.apiKey,
        mossSessionId: input.mossSessionId,
        controlCredential: input.controlCredential,
        userId: input.userId
      })
    } catch (error) {
      throw sanitizeBrokerError(
        error,
        [resolved.apiKey, input.controlCredential],
        'moss_grant_failed',
        'MOSS grant request failed'
      )
    }
  }

  async endSession(input: {
    mossSessionId: string
    controlCredential: string
  }): Promise<{ closed: boolean }> {
    try {
      return await this.port.endSession(input)
    } catch (error) {
      throw sanitizeBrokerError(
        error,
        [input.controlCredential],
        'moss_close_failed',
        'MOSS close request failed'
      )
    }
  }

  private async requireApiKey(): Promise<ResolvedMossApiKey> {
    let resolved: ResolvedMossApiKey | null
    try {
      resolved = await this.resolveApiKey()
    } catch {
      throw new MossRealtimeError(
        'moss_api_key_unreadable',
        'MOSS API key could not be read on this host',
        { retryable: false }
      )
    }
    if (!resolved) {
      throw new MossRealtimeError('moss_api_key_missing', 'MOSS API key is not configured', {
        retryable: false
      })
    }
    return resolved
  }
}

function redact(value: string, secrets: readonly (string | undefined)[]): string {
  let redacted = value
  for (const secret of secrets) {
    if (secret) {
      redacted = redacted.split(secret).join('[redacted]')
    }
  }
  return redacted
}

function sanitizeBrokerError(
  error: unknown,
  secrets: readonly string[],
  fallbackCode: string,
  fallbackMessage: string
): MossRealtimeError {
  if (error instanceof MossRealtimeError) {
    return new MossRealtimeError(error.code, redact(error.message, secrets), {
      status: error.status,
      retryable: error.retryable,
      retryAfterMs: error.retryAfterMs
    })
  }
  return new MossRealtimeError(fallbackCode, fallbackMessage, { retryable: false })
}
