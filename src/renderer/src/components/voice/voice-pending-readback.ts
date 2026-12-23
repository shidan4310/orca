import type { VoicePendingAction } from '../../../../shared/realtime-voice/voice-call-types'

/** MOSS-Live `response.create` accepts `response.speech` up to 2,000 Unicode characters. */
export const VOICE_READBACK_MAX_SPEECH_CHARS = 2000

export type VoicePendingReadbackEvent = {
  action: 'response.create'
  event_id: string
  response: {
    speech: string
    interrupt: true
  }
}

type ReadbackAction = Pick<
  VoicePendingAction,
  'id' | 'kind' | 'summary' | 'requiredSource' | 'status'
>

function clampChars(text: string, max: number): string {
  const chars = Array.from(text)
  return chars.length <= max ? text : chars.slice(0, max).join('')
}

function normalizedSummary(action: ReadbackAction): string {
  const compact = action.summary.trim().replace(/\s+/g, ' ')
  return compact || action.kind.trim() || '此操作'
}

/** Deterministic spoken prompt; voice uses the exact confirmation words the backend matches. */
export function pendingReadbackText(
  action: Pick<VoicePendingAction, 'kind' | 'summary' | 'requiredSource'>
): string {
  const summary = normalizedSummary({
    id: '',
    kind: action.kind,
    summary: action.summary,
    requiredSource: action.requiredSource,
    status: 'pending'
  })
  const prefix = '待确认操作：'
  const suffix =
    action.requiredSource === 'ui' ? '。请在屏幕上点击确认或取消。' : '。请说“确认”或“取消”。'
  const budget =
    VOICE_READBACK_MAX_SPEECH_CHARS - Array.from(prefix).length - Array.from(suffix).length
  return `${prefix}${clampChars(summary, Math.max(1, budget))}${suffix}`
}

/** Build the supported foreground readback event, or null when the action is not open. */
export function buildPendingReadbackEvent(
  action: ReadbackAction
): VoicePendingReadbackEvent | null {
  if (action.status !== 'pending') {
    return null
  }
  if (action.requiredSource !== 'voice' && action.requiredSource !== 'ui') {
    return null
  }
  return {
    action: 'response.create',
    event_id: `voice-readback-${action.id.slice(0, 240)}`,
    response: {
      speech: pendingReadbackText(action),
      interrupt: true
    }
  }
}

/** Per-call readback dedupe; keyed by action id and transition so replays stay silent. */
export class VoicePendingReadbackTracker {
  private readonly sent = new Set<string>()

  reset(): void {
    this.sent.clear()
  }

  take(action: ReadbackAction): VoicePendingReadbackEvent | null {
    if (action.status !== 'pending') {
      return null
    }
    const key = `${action.id}:${action.status}`
    if (this.sent.has(key)) {
      return null
    }
    const event = buildPendingReadbackEvent(action)
    if (!event) {
      return null
    }
    this.sent.add(key)
    return event
  }

  forget(actionId: string): void {
    this.sent.delete(`${actionId}:pending`)
  }
}
