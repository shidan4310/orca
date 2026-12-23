import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { VoiceDelegationRequest } from '../../shared/realtime-voice/voice-delegation-protocol'
import type { VoiceDelegationHandle } from './voice-delegation-driver-types'

export type DelegationEntry = {
  callId: string
  request: VoiceDelegationRequest
  runtime: OrcaRuntimeService | null
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  appendSeq: number
  lastProgress: string | null
  handle: VoiceDelegationHandle | null
  timeoutTimer: ReturnType<typeof setTimeout> | null
  settled: boolean
  cancelled: boolean
}

export class VoiceDelegationQueue {
  private readonly entriesByCall = new Map<string, Map<string, DelegationEntry>>()
  private readonly queueByCall = new Map<string, DelegationEntry[]>()
  private readonly activeByCall = new Map<string, DelegationEntry>()

  create(
    callId: string,
    request: VoiceDelegationRequest,
    runtime: OrcaRuntimeService | null
  ): DelegationEntry | null {
    let entries = this.entriesByCall.get(callId)
    if (!entries) {
      entries = new Map()
      this.entriesByCall.set(callId, entries)
    }
    if (entries.has(request.delegationId)) {
      return null
    }
    const entry: DelegationEntry = {
      callId,
      request,
      runtime,
      status: 'queued',
      appendSeq: 0,
      lastProgress: null,
      handle: null,
      timeoutTimer: null,
      settled: false,
      cancelled: false
    }
    entries.set(request.delegationId, entry)
    return entry
  }

  entry(callId: string, delegationId: string): DelegationEntry | undefined {
    return this.entriesByCall.get(callId)?.get(delegationId)
  }

  active(callId: string): DelegationEntry | undefined {
    return this.activeByCall.get(callId)
  }

  queueLength(callId: string): number {
    return this.queueByCall.get(callId)?.length ?? 0
  }

  setActive(entry: DelegationEntry): void {
    this.activeByCall.set(entry.callId, entry)
  }

  enqueue(entry: DelegationEntry): void {
    entry.status = 'queued'
    const queue = this.queueByCall.get(entry.callId) ?? []
    this.queueByCall.set(entry.callId, [...queue, entry])
  }

  removeQueued(callId: string, entry: DelegationEntry): void {
    const queue = this.queueByCall.get(callId)
    if (!queue) {
      return
    }
    const next = queue.filter((item) => item !== entry)
    if (next.length > 0) {
      this.queueByCall.set(callId, next)
    } else {
      this.queueByCall.delete(callId)
    }
  }

  clearActive(callId: string, entry: DelegationEntry): void {
    if (this.activeByCall.get(callId) === entry) {
      this.activeByCall.delete(callId)
    }
  }

  nextQueued(callId: string): DelegationEntry | null {
    if (this.activeByCall.has(callId)) {
      return null
    }
    const queue = this.queueByCall.get(callId)
    if (!queue) {
      return null
    }
    for (;;) {
      const next = queue.shift()
      if (!next) {
        this.queueByCall.delete(callId)
        return null
      }
      if (!next.settled && !next.cancelled) {
        return next
      }
    }
  }

  entriesForCall(callId: string): DelegationEntry[] {
    return Array.from(this.entriesByCall.get(callId)?.values() ?? [])
  }

  callIds(): string[] {
    return Array.from(this.entriesByCall.keys())
  }

  clearCall(callId: string): void {
    this.entriesByCall.delete(callId)
    this.queueByCall.delete(callId)
    this.activeByCall.delete(callId)
  }

  clear(): void {
    this.entriesByCall.clear()
    this.queueByCall.clear()
    this.activeByCall.clear()
  }
}
