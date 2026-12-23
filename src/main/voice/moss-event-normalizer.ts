import type { MossNormalizedRealtimeEvent, MossRawRealtimeEvent } from './moss-realtime-port'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionalString(value: unknown, maxLength = 512): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value.slice(0, maxLength) : undefined
}

function optionalFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Maps MOSS-Live SDK call events to the backend's normalized voice event contract. */
export function normalizeMossRealtimeEvent(
  raw: MossRawRealtimeEvent | null | undefined
): MossNormalizedRealtimeEvent | null {
  if (!isRecord(raw)) {
    return null
  }
  const action = typeof raw.action === 'string' ? raw.action : null
  if (!action) {
    return null
  }
  const data = isRecord(raw.data) ? raw.data : {}
  const event: MossNormalizedRealtimeEvent | null = mapAction(action, data, raw)
  return event
}

function mapAction(
  action: string,
  data: Record<string, unknown>,
  raw: MossRawRealtimeEvent
): MossNormalizedRealtimeEvent | null {
  const delegationId = optionalString(data.delegation_id)
  const itemId = optionalString(data.item_id)
  if (action === 'input.transcript.updated' || action === 'output.transcript.updated') {
    const text = typeof data.text === 'string' ? data.text : ''
    return {
      kind: 'transcript',
      speaker: action.startsWith('input.') ? 'user' : 'assistant',
      text,
      final: false,
      ...(delegationId ? { delegationId } : {}),
      ...(itemId ? { itemId } : {})
    }
  }
  if (
    action === 'input.transcript.done' ||
    action === 'input.transcript.revised' ||
    action === 'output.transcript.done'
  ) {
    const text = typeof data.text === 'string' ? data.text : ''
    return {
      kind: 'transcript',
      speaker: action.startsWith('input.') ? 'user' : 'assistant',
      text,
      final: true,
      ...(delegationId ? { delegationId } : {}),
      ...(itemId ? { itemId } : {})
    }
  }
  if (action === 'response.interrupted') {
    const runId = optionalString(data.run_id)
    const turnId = optionalString(data.turn_id)
    return {
      kind: 'interruption',
      ...(runId ? { runId } : {}),
      ...(turnId ? { turnId } : {})
    }
  }
  if (action === 'session.closed') {
    const usage = isRecord(data.usage) ? data.usage : null
    if (!usage) {
      return null
    }
    const audioDurationMs = optionalFiniteNumber(usage.audio_duration_ms)
    if (audioDurationMs === undefined) {
      return null
    }
    const videoDurationMs = optionalFiniteNumber(usage.video_duration_ms)
    const webSearchCount = optionalFiniteNumber(usage.web_search_count)
    const sessionId = optionalString(data.session_id)
    return {
      kind: 'usage',
      audioDurationMs,
      ...(videoDurationMs !== undefined ? { videoDurationMs } : {}),
      ...(webSearchCount !== undefined ? { webSearchCount } : {}),
      ...(sessionId ? { mossSessionId: sessionId } : {})
    }
  }
  if (action === 'session.delegation.created' || action === 'session.delegation.cancelled') {
    const delegation = isRecord(data.delegation) ? data.delegation : data
    const id =
      optionalString(delegation.id) ??
      optionalString(data.delegation_id) ??
      optionalString(data.delegation)
    if (!id) {
      return null
    }
    return {
      kind: 'delegation',
      event: action === 'session.delegation.created' ? 'created' : 'cancelled',
      delegationId: id,
      ...(optionalString(delegation.objective)
        ? { objective: optionalString(delegation.objective) }
        : {}),
      ...(optionalString(delegation.purpose)
        ? { purpose: optionalString(delegation.purpose) }
        : {}),
      ...(optionalString(delegation.target) ? { target: optionalString(delegation.target) } : {})
    }
  }
  if (action === 'error') {
    const nested = isRecord(data.error) ? data.error : {}
    const code =
      optionalString(nested.code) ??
      (typeof nested.code === 'number' ? String(nested.code) : undefined) ??
      (typeof raw.code === 'string' || typeof raw.code === 'number'
        ? String(raw.code)
        : undefined) ??
      'moss_realtime_error'
    const message = optionalString(nested.message, 200) ?? optionalString(data.message, 200)
    const retryable = typeof nested.retryable === 'boolean' ? nested.retryable : undefined
    return {
      kind: 'error',
      code,
      ...(message ? { message } : {}),
      ...(retryable !== undefined ? { retryable } : {})
    }
  }
  return null
}
