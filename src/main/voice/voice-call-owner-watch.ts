import type { OrcaRuntimeService } from '../runtime/orca-runtime'

type OwnerRuntime = Partial<
  Pick<OrcaRuntimeService, 'registerSubscriptionCleanup' | 'cleanupSubscription'>
>

export type VoiceCallOwnerWatch = {
  readonly signal: AbortSignal
  markStarted(callId: string): void
  isCancelled(): boolean
  release(): void
}

/**
 * Ties a desktop voice call to its renderer connection lifetime. Connection cleanup, renderer loss,
 * or an aborted start request cancels startup and ends an active call immediately.
 */
export function watchVoiceCallOwner(input: {
  runtime: OwnerRuntime
  connectionId?: string
  externalSignal?: AbortSignal
  cleanupId: string
  onOwnerLost: (callId: string) => void
}): VoiceCallOwnerWatch {
  const controller = new AbortController()
  let callId: string | null = null
  let cancelled = false
  let released = false
  const ownerLost = (): void => {
    if (released) {
      return
    }
    cancelled = true
    if (!controller.signal.aborted) {
      controller.abort()
    }
    if (callId) {
      input.onOwnerLost(callId)
    }
  }
  const externalAbort = (): void => ownerLost()
  if (input.externalSignal?.aborted) {
    ownerLost()
  } else {
    input.externalSignal?.addEventListener('abort', externalAbort, { once: true })
  }
  if (input.connectionId && typeof input.runtime.registerSubscriptionCleanup === 'function') {
    input.runtime.registerSubscriptionCleanup(input.cleanupId, ownerLost, input.connectionId)
  }
  return {
    signal: controller.signal,
    markStarted: (startedCallId): void => {
      callId = startedCallId
      if (cancelled && !released) {
        input.onOwnerLost(startedCallId)
      }
    },
    isCancelled: () => cancelled,
    release: (): void => {
      if (released) {
        return
      }
      released = true
      input.externalSignal?.removeEventListener('abort', externalAbort)
      if (typeof input.runtime.cleanupSubscription === 'function') {
        try {
          input.runtime.cleanupSubscription(input.cleanupId)
        } catch {
          // The connection may already have retired this cleanup registration.
        }
      }
    }
  }
}
