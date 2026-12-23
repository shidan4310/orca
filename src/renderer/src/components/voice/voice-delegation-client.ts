import type { VoiceCallClientEvent } from '../../../../shared/realtime-voice/voice-call-types'
import type { VoiceDelegationAppendEvent } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import { parseVoiceDelegationEvent } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import type { VoiceRtcCall } from './voice-call-types'

export type VoiceDelegationClientDeps = {
  sendToBackend: (event: VoiceCallClientEvent) => void
  getRtc: () => VoiceRtcCall | null
  isCallOpen: () => boolean
}

type PendingAppend = {
  event: VoiceDelegationAppendEvent
  sent: boolean
}

/** Bridges MOSS browser delegation frames to Orca backend turns and back. */
export class VoiceDelegationClientBridge {
  private readonly pending = new Map<string, PendingAppend>()
  private readonly acked = new Set<string>()
  private readonly createdSeen = new Set<string>()
  private readonly cancelledSeen = new Set<string>()

  constructor(private readonly deps: VoiceDelegationClientDeps) {}

  handleSdkEvent(raw: unknown): boolean {
    const parsed = parseVoiceDelegationEvent(raw)
    if (!parsed) {
      return false
    }
    if (parsed.kind === 'created') {
      if (this.deps.isCallOpen() && !this.createdSeen.has(parsed.request.delegationId)) {
        this.createdSeen.add(parsed.request.delegationId)
        this.deps.sendToBackend({ kind: 'delegation_created', delegation: parsed.request })
      }
      return true
    }
    if (parsed.kind === 'cancelled') {
      if (this.deps.isCallOpen() && !this.cancelledSeen.has(parsed.cancellation.delegationId)) {
        this.cancelledSeen.add(parsed.cancellation.delegationId)
        this.deps.sendToBackend({ kind: 'delegation_cancelled', cancellation: parsed.cancellation })
      }
      return true
    }
    const alreadyAcked = this.acked.has(parsed.ack.clientEventId)
    this.pending.delete(parsed.ack.clientEventId)
    if (this.acked.size > 2048) {
      this.acked.clear()
    }
    this.acked.add(parsed.ack.clientEventId)
    if (!alreadyAcked && this.deps.isCallOpen()) {
      this.deps.sendToBackend({ kind: 'delegation_ack', ack: parsed.ack })
    }
    return true
  }

  handleBackendAppend(event: VoiceDelegationAppendEvent): void {
    if (!this.deps.isCallOpen() || this.acked.has(event.event_id)) {
      return
    }
    if (this.pending.has(event.event_id)) {
      return
    }
    this.pending.set(event.event_id, { event, sent: false })
    this.trySend(event.event_id)
  }

  flush(): void {
    if (!this.deps.isCallOpen()) {
      return
    }
    for (const eventId of Array.from(this.pending.keys())) {
      this.trySend(eventId)
    }
  }

  reset(): void {
    this.pending.clear()
    this.acked.clear()
    this.createdSeen.clear()
    this.cancelledSeen.clear()
  }

  private trySend(eventId: string): void {
    const entry = this.pending.get(eventId)
    const rtc = this.deps.getRtc()
    if (!entry || !rtc) {
      return
    }
    try {
      entry.sent = rtc.sendEvent(entry.event)
    } catch {
      entry.sent = false
    }
  }
}
