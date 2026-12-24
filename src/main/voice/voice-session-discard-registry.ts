import type { VoiceCallRecord } from '../../shared/realtime-voice/voice-call-types'

type Discard = () => Promise<void> | void

/** Tracks the voice-thread cleanup for calls that never reached active; cleared on active or call end. */
export class VoiceSessionDiscardRegistry {
  private readonly byCall = new Map<string, Discard>()

  remember(call: VoiceCallRecord, discard: Discard): void {
    if (!call.voiceSessionId.startsWith('voice-call:')) {
      this.byCall.set(call.callId, discard)
    }
  }

  forget(callId: string): void {
    this.byCall.delete(callId)
  }

  forgetCalls(calls: readonly VoiceCallRecord[]): void {
    for (const call of calls) {
      this.byCall.delete(call.callId)
    }
  }

  discard(callId: string): void {
    const discard = this.byCall.get(callId)
    if (!discard) {
      return
    }
    this.byCall.delete(callId)
    try {
      void Promise.resolve(discard()).catch(() => undefined)
    } catch {
      // Best-effort orphan session cleanup must not block call finalization.
    }
  }

  clear(): void {
    this.byCall.clear()
  }
}
