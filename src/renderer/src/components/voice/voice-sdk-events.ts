import type { CallEvent } from '@mossai/mosslive/webrtc'
import type {
  VoiceCallClientEvent,
  VoiceCallReceipt
} from '../../../../shared/realtime-voice/voice-call-types'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** SDK WebRTC events become backend client events; playback/delegation internals stay in the SDK. */
export function mapSdkCallEventToClientEvent(raw: CallEvent): VoiceCallClientEvent | null {
  const action = text(raw.action)
  if (!action) {
    return null
  }
  const data = isRecord(raw.data) ? raw.data : {}
  if (
    action === 'input.transcript.updated' ||
    action === 'output.transcript.updated' ||
    action === 'input.transcript.done' ||
    action === 'input.transcript.revised' ||
    action === 'output.transcript.done'
  ) {
    const value = text(data.text) ?? ''
    const final = action !== 'input.transcript.updated' && action !== 'output.transcript.updated'
    const delegationId = text(data.delegation_id)
    const itemId = text(data.item_id)
    return {
      kind: 'transcript',
      speaker: action.startsWith('input.') ? 'user' : 'assistant',
      text: value.slice(0, 100_000),
      final,
      ...(delegationId ? { delegationId: delegationId.slice(0, 512) } : {}),
      ...(itemId ? { itemId: itemId.slice(0, 512) } : {})
    }
  }
  if (action === 'response.interrupted') {
    const runId = text(data.run_id)
    const turnId = text(data.turn_id)
    return {
      kind: 'interruption',
      ...(runId ? { runId } : {}),
      ...(turnId ? { turnId } : {})
    }
  }
  if (action === 'session.closed') {
    const usage = isRecord(data.usage) ? data.usage : null
    const audioDurationMs = usage ? finiteNumber(usage.audio_duration_ms) : undefined
    if (audioDurationMs === undefined) {
      return null
    }
    const videoDurationMs = finiteNumber(usage?.video_duration_ms)
    const webSearchCount = finiteNumber(usage?.web_search_count)
    const mossSessionId = text(data.session_id)
    return {
      kind: 'usage',
      audioDurationMs,
      ...(videoDurationMs !== undefined ? { videoDurationMs } : {}),
      ...(webSearchCount !== undefined ? { webSearchCount } : {}),
      ...(mossSessionId ? { mossSessionId } : {})
    }
  }
  if (action === 'error') {
    const nested = isRecord(data.error) ? data.error : {}
    const code =
      text(nested.code) ??
      (typeof nested.code === 'number' ? String(nested.code) : undefined) ??
      (typeof raw.code === 'string' || typeof raw.code === 'number'
        ? String(raw.code)
        : undefined) ??
      'moss_error'
    const message = text(nested.message)?.slice(0, 500)
    return {
      kind: 'error',
      code: code.slice(0, 128),
      ...(message ? { message } : {})
    }
  }
  return null
}

export function mapSdkReceipt(receipt: {
  session_id: string
  usage?: { audio_duration_ms?: number; video_duration_ms?: number; web_search_count?: number }
}): VoiceCallReceipt {
  const usage = isRecord(receipt.usage) ? receipt.usage : undefined
  const audioDurationMs = finiteNumber(usage?.audio_duration_ms)
  const videoDurationMs = finiteNumber(usage?.video_duration_ms)
  const webSearchCount = finiteNumber(usage?.web_search_count)
  return {
    sessionId: receipt.session_id,
    ...(audioDurationMs !== undefined ? { audioDurationMs } : {}),
    ...(videoDurationMs !== undefined ? { videoDurationMs } : {}),
    ...(webSearchCount !== undefined ? { webSearchCount } : {})
  }
}
