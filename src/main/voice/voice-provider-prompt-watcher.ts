import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { AgentSessionSubscribeEvent } from '../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-host'
import { requireStructuredHost } from '../bots/bot-chat-session'
import type {
  VoiceCallRecord,
  VoiceCallServerEvent
} from '../../shared/realtime-voice/voice-call-types'
import type { VoiceProviderPrompt } from '../../shared/realtime-voice/voice-provider-prompt'
import { toVoiceProviderPrompt } from './voice-provider-prompt-convert'
import type { VoiceCallErrorCode } from './voice-call-error'

type ProviderPromptEvent = Extract<VoiceCallServerEvent, { type: 'provider_prompt' }>

export type VoiceProviderPromptWatcherDeps = {
  emit: (callId: string, event: ProviderPromptEvent) => void
  getDelegationId?: (callId: string) => string | null
  requireHost?: (runtime: OrcaRuntimeService) => Promise<StructuredAgentSessionHost>
}

type PromptEntry = { prompt: VoiceProviderPrompt; sequence: number }
type Watch = {
  callId: string
  sessionId: string
  runtime: OrcaRuntimeService
  prompts: Map<string, PromptEntry>
  nextSequence: number
  fence: number | null
  unsubscribe: (() => void) | null
  lastSignature: string
  disposed: boolean
}

export type VoiceProviderPromptLookup =
  | { ok: true; prompt: VoiceProviderPrompt }
  | {
      ok: false
      error: Extract<VoiceCallErrorCode, 'voice_prompt_not_pending' | 'voice_prompt_stale'>
    }

function promptList(watch: Watch): VoiceProviderPrompt[] {
  return [...watch.prompts.values()]
    .sort(
      (left, right) =>
        left.sequence - right.sequence || left.prompt.itemId.localeCompare(right.prompt.itemId)
    )
    .map((entry) => entry.prompt)
}

function sequenceFor(item: AgentJournalRenderItem, watch: Watch): number {
  return typeof item.sequence === 'number' && Number.isFinite(item.sequence)
    ? item.sequence
    : watch.nextSequence++
}

/** Follows the voice thread's journal and projects pending provider approvals/questions to the call stream. */
export class VoiceProviderPromptWatcher {
  private readonly watches = new Map<string, Watch>()

  constructor(private readonly deps: VoiceProviderPromptWatcherDeps) {}

  startCall(call: VoiceCallRecord, runtime: OrcaRuntimeService | null): void {
    if (
      !runtime ||
      call.endedAt !== null ||
      call.state === 'ending' ||
      call.state === 'ended' ||
      call.voiceSessionId.startsWith('voice-call:')
    ) {
      return
    }
    this.stopCall(call.callId)
    const watch: Watch = {
      callId: call.callId,
      sessionId: call.voiceSessionId,
      runtime,
      prompts: new Map(),
      nextSequence: 0,
      fence: null,
      unsubscribe: null,
      lastSignature: '[]',
      disposed: false
    }
    this.watches.set(call.callId, watch)
    void this.attach(watch)
  }

  stopCall(callId: string): void {
    const watch = this.watches.get(callId)
    if (watch) {
      this.closeWatch(watch, true)
    }
  }

  dispose(): void {
    for (const callId of Array.from(this.watches.keys())) {
      this.stopCall(callId)
    }
  }

  getPrompts(callId: string): VoiceProviderPrompt[] {
    const watch = this.watches.get(callId)
    return watch && !watch.disposed ? promptList(watch) : []
  }

  getFence(callId: string): number | null {
    const watch = this.watches.get(callId)
    return watch && !watch.disposed ? watch.fence : null
  }

  findPrompt(
    callId: string,
    sessionId: string,
    itemId: string,
    expectedRevision: number,
    kind: VoiceProviderPrompt['kind']
  ): VoiceProviderPromptLookup {
    const watch = this.watches.get(callId)
    if (!watch || watch.disposed || watch.sessionId !== sessionId) {
      return { ok: false, error: 'voice_prompt_not_pending' }
    }
    const entry = watch.prompts.get(itemId)
    if (!entry) {
      return { ok: false, error: 'voice_prompt_not_pending' }
    }
    if (entry.prompt.kind !== kind || entry.prompt.revision !== expectedRevision) {
      return { ok: false, error: 'voice_prompt_stale' }
    }
    return { ok: true, prompt: entry.prompt }
  }

  removePrompt(callId: string, itemId: string): void {
    const watch = this.watches.get(callId)
    if (!watch || watch.disposed || !watch.prompts.delete(itemId)) {
      return
    }
    this.publish(watch)
  }

  private async attach(watch: Watch): Promise<void> {
    try {
      const host = await (this.deps.requireHost ?? requireStructuredHost)(watch.runtime)
      if (watch.disposed) {
        return
      }
      const unsubscribe = await host.subscribe({
        id: `voice-provider-prompts:${watch.callId}`,
        sessionId: watch.sessionId,
        emit: (event) => this.onEvent(watch, event)
      })
      if (watch.disposed) {
        unsubscribe()
      } else {
        watch.unsubscribe = unsubscribe
      }
    } catch {
      if (!watch.disposed) {
        watch.disposed = true
        this.watches.delete(watch.callId)
      }
    }
  }

  private onEvent(watch: Watch, event: AgentSessionSubscribeEvent): void {
    if (watch.disposed) {
      return
    }
    try {
      if (event.type === 'snapshot' || event.type === 'reset') {
        this.recordFence(watch, event.fence)
        this.replaceItems(watch, event.type === 'snapshot' ? event.page.items : event.page.items)
        return
      }
      if (event.type === 'batch') {
        this.recordFence(watch, event.fence)
        this.applyBatch(watch, event.batch.items, event.batch.removedItemIds)
        return
      }
      if (event.type === 'end') {
        this.closeWatch(watch, true)
      }
    } catch {
      // Malformed provider frames must not break the call subscription.
    }
  }

  private recordFence(watch: Watch, fence: number | undefined): void {
    if (typeof fence === 'number' && Number.isInteger(fence) && fence > 0) {
      watch.fence = fence
    }
  }

  private currentDelegationId(callId: string): string | null {
    try {
      return this.deps.getDelegationId?.(callId) ?? null
    } catch {
      return null
    }
  }

  private replaceItems(watch: Watch, items: readonly AgentJournalRenderItem[]): void {
    const next = new Map<string, PromptEntry>()
    for (const item of items) {
      if (!item || typeof item.itemId !== 'string') {
        continue
      }
      const existing = watch.prompts.get(item.itemId)
      const prompt = toVoiceProviderPrompt(
        item,
        watch.callId,
        existing?.prompt.delegationId ?? this.currentDelegationId(watch.callId)
      )
      if (prompt) {
        next.set(item.itemId, {
          prompt,
          sequence: existing?.sequence ?? sequenceFor(item, watch)
        })
      }
    }
    watch.prompts = next
    this.publish(watch)
  }

  private applyBatch(
    watch: Watch,
    items: readonly AgentJournalRenderItem[],
    removedItemIds: readonly string[]
  ): void {
    let changed = false
    for (const removedId of removedItemIds) {
      if (watch.prompts.delete(removedId)) {
        changed = true
      }
    }
    for (const item of items) {
      if (!item || typeof item.itemId !== 'string') {
        continue
      }
      const existing = watch.prompts.get(item.itemId)
      const prompt = toVoiceProviderPrompt(
        item,
        watch.callId,
        existing?.prompt.delegationId ?? this.currentDelegationId(watch.callId)
      )
      if (!prompt) {
        if (watch.prompts.delete(item.itemId)) {
          changed = true
        }
        continue
      }
      const entry = {
        prompt,
        sequence: existing?.sequence ?? sequenceFor(item, watch)
      }
      if (!existing || JSON.stringify(existing.prompt) !== JSON.stringify(entry.prompt)) {
        watch.prompts.set(item.itemId, entry)
        changed = true
      }
    }
    if (changed) {
      this.publish(watch)
    }
  }

  private publish(watch: Watch): void {
    const prompts = promptList(watch)
    const signature = JSON.stringify(prompts)
    if (signature === watch.lastSignature) {
      return
    }
    watch.lastSignature = signature
    try {
      this.deps.emit(watch.callId, {
        type: 'provider_prompt',
        callId: watch.callId,
        prompt: prompts[0] ?? null,
        prompts
      })
    } catch {
      // A listener error must not strand watcher state.
    }
  }

  private closeWatch(watch: Watch, emitClear: boolean): void {
    if (watch.disposed) {
      return
    }
    watch.disposed = true
    if (watch.unsubscribe) {
      try {
        watch.unsubscribe()
      } catch {
        // Host subscription may already be gone.
      }
      watch.unsubscribe = null
    }
    this.watches.delete(watch.callId)
    if (emitClear && watch.prompts.size > 0) {
      watch.prompts.clear()
      watch.lastSignature = '[]'
      try {
        this.deps.emit(watch.callId, {
          type: 'provider_prompt',
          callId: watch.callId,
          prompt: null,
          prompts: []
        })
      } catch {
        // Listener errors are isolated from teardown.
      }
    }
  }
}
