import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type {
  VoiceDelegationAck,
  VoiceDelegationAppendEvent,
  VoiceDelegationCancellation,
  VoiceDelegationRequest
} from '../../shared/realtime-voice/voice-delegation-protocol'
import type { VoiceCallStore } from './voice-call-store'
import type {
  VoiceDelegationDriver,
  VoiceDelegationDriverResult,
  VoiceDelegationHandle
} from './voice-delegation-driver-types'
import { VoiceDelegationOutput } from './voice-delegation-output'
import { VoiceDelegationQueue, type DelegationEntry } from './voice-delegation-queue'
import {
  normalizeDelegationError,
  normalizeDelegationProgress,
  VOICE_DELEGATION_DEFAULT_TIMEOUT_MS
} from './voice-delegation-text'

export type VoiceDelegationCoordinatorDeps = {
  store: VoiceCallStore
  getRuntime: () => OrcaRuntimeService | null
  emitAppend: (callId: string, event: VoiceDelegationAppendEvent) => void
  recordTranscript: (input: {
    callId: string
    delegationId: string
    text: string
    at: number
  }) => void
  now: () => number
  setTimer: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer: (handle: ReturnType<typeof setTimeout>) => void
  driver: VoiceDelegationDriver
  timeoutMs?: number
  maxQueue?: number
}

const MAX_ACK_CACHE = 2048

export class VoiceDelegationCoordinator {
  private readonly queue = new VoiceDelegationQueue()
  private readonly ackedEventIds = new Set<string>()
  /** Deletion/shutdown blocks new delegations; normal hangup keeps existing work running. */
  private readonly sealedCalls = new Set<string>()
  private readonly output: VoiceDelegationOutput

  constructor(private readonly deps: VoiceDelegationCoordinatorDeps) {
    this.output = new VoiceDelegationOutput({
      store: deps.store,
      emitAppend: deps.emitAppend,
      recordTranscript: deps.recordTranscript,
      now: deps.now
    })
  }

  handleCreated(callId: string, request: VoiceDelegationRequest): void {
    const call = this.deps.store.getCall(callId)
    if (!call || this.sealedCalls.has(callId)) {
      return
    }
    const entry = this.queue.create(callId, request, this.deps.getRuntime())
    if (!entry) {
      return
    }
    if (call.voiceSessionId.startsWith('voice-call:')) {
      this.rejectUnstarted(entry, 'The voice session is not ready.')
      return
    }
    if (!entry.runtime) {
      this.rejectUnstarted(entry, 'The voice runtime is unavailable.')
      return
    }
    this.output.started(callId, request)
    if (!this.queue.active(callId) && this.queue.queueLength(callId) === 0) {
      this.startEntry(entry)
      return
    }
    if (this.queue.queueLength(callId) >= (this.deps.maxQueue ?? 8)) {
      this.rejectUnstarted(entry, 'The delegated task queue is full.')
      return
    }
    this.queue.enqueue(entry)
  }

  handleCancelled(callId: string, cancellation: VoiceDelegationCancellation): void {
    const entry = this.queue.entry(callId, cancellation.delegationId)
    if (!entry || entry.settled) {
      return
    }
    entry.cancelled = true
    const wasActive = this.queue.active(callId) === entry
    this.queue.removeQueued(callId, entry)
    this.finish(entry, 'cancelled', {
      cancelDriver: cancellation.reason ?? 'cancelled',
      startNext: wasActive
    })
    this.output.cancelled(callId, entry.request, cancellation.reason)
  }

  activeDelegationId(callId: string): string | null {
    return this.queue.active(callId)?.request.delegationId ?? null
  }

  handleAck(_callId: string, ack: VoiceDelegationAck): void {
    if (this.ackedEventIds.size >= MAX_ACK_CACHE) {
      this.ackedEventIds.clear()
    }
    this.ackedEventIds.add(ack.clientEventId)
  }

  cancelCall(callId: string, reason = 'call_ended'): void {
    this.sealedCalls.add(callId)
    const entries = this.queue.entriesForCall(callId)
    if (entries.length === 0) {
      return
    }
    for (const entry of entries) {
      if (entry.settled) {
        continue
      }
      entry.cancelled = true
      this.finish(entry, 'cancelled', { cancelDriver: reason, startNext: false })
      this.output.cancelled(callId, entry.request, reason)
    }
    this.queue.clearCall(callId)
  }

  dispose(): void {
    for (const callId of this.queue.callIds()) {
      this.cancelCall(callId, 'app_quit')
    }
    this.queue.clear()
    this.ackedEventIds.clear()
  }

  private rejectUnstarted(entry: DelegationEntry, error: string): void {
    entry.settled = true
    entry.status = 'failed'
    this.output.failed(entry.callId, entry.request, error)
  }

  private startEntry(entry: DelegationEntry): void {
    if (entry.settled || entry.cancelled || !entry.runtime) {
      return
    }
    const call = this.deps.store.getCall(entry.callId)
    if (!call) {
      this.finish(entry, 'cancelled', { cancelDriver: 'call_deleted', startNext: false })
      return
    }
    entry.status = 'running'
    this.queue.setActive(entry)
    this.emitProgress(entry, 'Working on the delegated task.')
    const timeoutMs = this.deps.timeoutMs ?? VOICE_DELEGATION_DEFAULT_TIMEOUT_MS
    if (timeoutMs > 0) {
      entry.timeoutTimer = this.deps.setTimer(() => {
        if (!entry.settled) {
          this.failEntry(entry, 'The delegated task timed out.', 'timeout')
        }
      }, timeoutMs)
    }
    const runtime = entry.runtime
    let started: Promise<VoiceDelegationHandle>
    try {
      started = Promise.resolve(
        this.deps.driver.start({
          runtime,
          call,
          request: entry.request,
          onProgress: (text) => this.onProgress(entry, text)
        })
      )
    } catch (error) {
      this.failEntry(entry, normalizeDelegationError(error))
      return
    }
    void started.then(
      (handle) => this.attachHandle(entry, handle),
      (error: unknown) => this.failEntry(entry, normalizeDelegationError(error))
    )
  }

  private attachHandle(entry: DelegationEntry, handle: VoiceDelegationHandle): void {
    if (entry.settled || entry.cancelled) {
      void Promise.resolve(handle.cancel('cancelled'))
        .catch(() => undefined)
        .finally(() => handle.dispose?.())
      return
    }
    entry.handle = handle
    void handle.result.then(
      (result) => this.onDriverResult(entry, result),
      (error: unknown) =>
        this.failEntry(entry, normalizeDelegationError(error) || 'The delegated task failed.')
    )
  }

  private onProgress(entry: DelegationEntry, text: string): void {
    if (entry.settled || entry.cancelled) {
      return
    }
    if (!this.deps.store.getCall(entry.callId)) {
      return
    }
    const progress = normalizeDelegationProgress(text)
    if (!progress || progress === entry.lastProgress) {
      return
    }
    entry.lastProgress = progress
    this.emitProgress(entry, progress)
  }

  private emitProgress(entry: DelegationEntry, content: string): void {
    this.output.progress(entry.callId, entry.request, content, entry.appendSeq++)
  }

  private onDriverResult(entry: DelegationEntry, result: VoiceDelegationDriverResult): void {
    if (entry.settled || entry.cancelled) {
      return
    }
    if (result.status === 'completed') {
      this.output.completed(entry.callId, entry.request, result.result)
      this.finish(entry, 'completed')
      return
    }
    if (result.status === 'cancelled') {
      this.failEntry(entry, 'The delegated task was cancelled.')
      return
    }
    this.failEntry(entry, normalizeDelegationError(result.error))
  }

  private failEntry(entry: DelegationEntry, error: string, cancelReason?: string): void {
    if (entry.settled) {
      return
    }
    this.output.failed(entry.callId, entry.request, error)
    this.finish(entry, 'failed', cancelReason ? { cancelDriver: cancelReason } : {})
  }

  private finish(
    entry: DelegationEntry,
    status: 'completed' | 'failed' | 'cancelled',
    options: { cancelDriver?: string; startNext?: boolean } = {}
  ): void {
    if (entry.settled) {
      return
    }
    entry.settled = true
    entry.status = status
    if (entry.timeoutTimer) {
      this.deps.clearTimer(entry.timeoutTimer)
      entry.timeoutTimer = null
    }
    this.queue.clearActive(entry.callId, entry)
    const handle = entry.handle
    entry.handle = null
    if (handle) {
      if (options.cancelDriver) {
        try {
          void Promise.resolve(handle.cancel(options.cancelDriver))
            .catch(() => undefined)
            .finally(() => handle.dispose?.())
        } catch {
          handle.dispose?.()
        }
      } else {
        handle.dispose?.()
      }
    }
    if (options.startNext !== false) {
      this.startNext(entry.callId)
    }
  }

  private startNext(callId: string): void {
    const next = this.queue.nextQueued(callId)
    if (next) {
      this.startEntry(next)
    }
  }
}
