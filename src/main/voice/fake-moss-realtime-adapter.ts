import {
  MOSS_RTC_AUDIO_PROTOCOL,
  MOSS_RTC_PROTOCOL_VERSION,
  type MossPortCreateGrantInput,
  type MossPortEndSessionInput,
  type MossPortResumeGrantInput,
  type MossRealtimePort,
  type MossSessionGrantResult
} from './moss-realtime-port'

type RecordedCreate = Omit<MossPortCreateGrantInput, 'apiKey'> & { hadApiKey: boolean }
type RecordedResume = Omit<MossPortResumeGrantInput, 'apiKey'> & { hadApiKey: boolean }

/** Deterministic in-memory port for unit tests and fake-mode development; never talks to MOSS. */
export class FakeMossRealtimeAdapter implements MossRealtimePort {
  readonly created: RecordedCreate[] = []
  readonly resumed: RecordedResume[] = []
  readonly ended: MossPortEndSessionInput[] = []
  private failure: Error | null = null
  private grantCounter = 0
  private readonly now: () => number
  private readonly expiresInSeconds: number

  constructor(options: { now?: () => number; expiresInSeconds?: number } = {}) {
    this.now = options.now ?? Date.now
    this.expiresInSeconds = options.expiresInSeconds ?? 120
  }

  failNext(error: Error): void {
    this.failure = error
  }

  async createSessionGrant(input: MossPortCreateGrantInput): Promise<MossSessionGrantResult> {
    this.throwIfFailing()
    const { apiKey: _apiKey, signal: _signal, ...rest } = input
    this.created.push({ ...rest, hadApiKey: Boolean(_apiKey) })
    return this.makeGrant(input.model)
  }

  async createResumeGrant(input: MossPortResumeGrantInput): Promise<MossSessionGrantResult> {
    this.throwIfFailing()
    const { apiKey: _apiKey, ...rest } = input
    this.resumed.push({ ...rest, hadApiKey: Boolean(_apiKey) })
    return this.makeGrant('')
  }

  async endSession(input: MossPortEndSessionInput): Promise<{ closed: boolean }> {
    this.throwIfFailing()
    this.ended.push({ ...input })
    return { closed: true }
  }

  private throwIfFailing(): void {
    if (this.failure) {
      const error = this.failure
      this.failure = null
      throw error
    }
  }

  private makeGrant(model: string): MossSessionGrantResult {
    this.grantCounter += 1
    const expiresIn = this.expiresInSeconds
    return {
      grant: {
        protocol: {
          version: MOSS_RTC_PROTOCOL_VERSION,
          audio: MOSS_RTC_AUDIO_PROTOCOL,
          max_connection_seconds: 3600
        },
        connect_credential: `rtc_connect_fake_${this.grantCounter}`,
        rtc_configuration: { iceServers: [], iceTransportPolicy: 'relay' },
        expires_in: expiresIn
      },
      model,
      expiresAt: this.now() + expiresIn * 1000
    }
  }
}
