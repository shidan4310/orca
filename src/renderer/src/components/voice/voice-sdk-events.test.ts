import { describe, expect, it } from 'vitest'
import type { CallEvent } from '@mossai/mosslive/webrtc'
import { mapSdkCallEventToClientEvent, mapSdkReceipt } from './voice-sdk-events'

function sdkEvent(action: string, data: Record<string, unknown> = {}): CallEvent {
  return { kind: 'event', action, data }
}

describe('voice SDK event mapping', () => {
  it('maps streaming and final transcripts for both speakers', () => {
    expect(
      mapSdkCallEventToClientEvent(sdkEvent('input.transcript.updated', { text: 'hel' }))
    ).toEqual({
      kind: 'transcript',
      speaker: 'user',
      text: 'hel',
      final: false
    })
    expect(
      mapSdkCallEventToClientEvent(
        sdkEvent('input.transcript.revised', { text: 'hello', item_id: 'item-1' })
      )
    ).toEqual({
      kind: 'transcript',
      speaker: 'user',
      text: 'hello',
      final: true,
      itemId: 'item-1'
    })
    expect(
      mapSdkCallEventToClientEvent(sdkEvent('output.transcript.done', { text: 'hi there' }))
    ).toEqual({
      kind: 'transcript',
      speaker: 'assistant',
      text: 'hi there',
      final: true
    })
  })

  it('maps interruption, usage receipts and errors', () => {
    expect(
      mapSdkCallEventToClientEvent(
        sdkEvent('response.interrupted', { run_id: 'run-1', turn_id: 'turn-1' })
      )
    ).toEqual({ kind: 'interruption', runId: 'run-1', turnId: 'turn-1' })
    expect(
      mapSdkCallEventToClientEvent(
        sdkEvent('session.closed', {
          session_id: 'moss-1',
          usage: { audio_duration_ms: 12_500, video_duration_ms: 0, web_search_count: 0 }
        })
      )
    ).toEqual({
      kind: 'usage',
      audioDurationMs: 12_500,
      videoDurationMs: 0,
      webSearchCount: 0,
      mossSessionId: 'moss-1'
    })
    expect(
      mapSdkCallEventToClientEvent(
        sdkEvent('error', { error: { code: 'permission_revoked', message: 'revoked' } })
      )
    ).toEqual({ kind: 'error', code: 'permission_revoked', message: 'revoked' })
  })

  it('ignores internal playback, attachment and delegation events', () => {
    expect(
      mapSdkCallEventToClientEvent(sdkEvent('session_attached', { session_id: 'x' }))
    ).toBeNull()
    expect(mapSdkCallEventToClientEvent(sdkEvent('playback.chunk.completed'))).toBeNull()
    expect(
      mapSdkCallEventToClientEvent(
        sdkEvent('session.delegation.created', { delegation: { id: 'd' } })
      )
    ).toBeNull()
    expect(mapSdkCallEventToClientEvent(sdkEvent('session.closed', {}))).toBeNull()
  })

  it('maps hangup receipts without inventing missing usage', () => {
    expect(mapSdkReceipt({ session_id: 'moss-1' })).toEqual({ sessionId: 'moss-1' })
    expect(
      mapSdkReceipt({
        session_id: 'moss-1',
        usage: { audio_duration_ms: 500, web_search_count: 1 }
      })
    ).toEqual({ sessionId: 'moss-1', audioDurationMs: 500, webSearchCount: 1 })
  })
})
