import { describe, expect, it } from 'vitest'
import { normalizeMossRealtimeEvent } from './moss-event-normalizer'

describe('normalizeMossRealtimeEvent', () => {
  it('maps streaming and final transcripts', () => {
    expect(
      normalizeMossRealtimeEvent({ action: 'input.transcript.updated', data: { text: 'hi' } })
    ).toEqual({ kind: 'transcript', speaker: 'user', text: 'hi', final: false })
    expect(
      normalizeMossRealtimeEvent({ action: 'input.transcript.revised', data: { text: 'hello' } })
    ).toEqual({ kind: 'transcript', speaker: 'user', text: 'hello', final: true })
    expect(
      normalizeMossRealtimeEvent({
        action: 'output.transcript.done',
        data: { text: 'hi there', item_id: 'item-1', delegation_id: 'del-1' }
      })
    ).toEqual({
      kind: 'transcript',
      speaker: 'assistant',
      text: 'hi there',
      final: true,
      itemId: 'item-1',
      delegationId: 'del-1'
    })
  })

  it('maps interruptions, usage receipts and delegations', () => {
    expect(
      normalizeMossRealtimeEvent({
        action: 'response.interrupted',
        data: { run_id: 'run-1', turn_id: 'turn-1' }
      })
    ).toEqual({ kind: 'interruption', runId: 'run-1', turnId: 'turn-1' })
    expect(
      normalizeMossRealtimeEvent({
        action: 'session.closed',
        data: {
          session_id: 'moss-1',
          usage: {
            audio_duration_ms: 12_000,
            video_duration_ms: 0,
            web_search_count: 0
          }
        }
      })
    ).toEqual({
      kind: 'usage',
      audioDurationMs: 12_000,
      videoDurationMs: 0,
      webSearchCount: 0,
      mossSessionId: 'moss-1'
    })
    expect(
      normalizeMossRealtimeEvent({
        action: 'session.delegation.created',
        data: {
          delegation: { id: 'del-1', type: 'task', target: 'bot', objective: 'Book a room' },
          context: [{ role: 'user', content: 'book a room' }]
        }
      })
    ).toEqual({
      kind: 'delegation',
      event: 'created',
      delegationId: 'del-1',
      objective: 'Book a room',
      target: 'bot'
    })
    expect(
      normalizeMossRealtimeEvent({
        action: 'session.delegation.cancelled',
        data: { delegation_id: 'del-1' }
      })
    ).toEqual({ kind: 'delegation', event: 'cancelled', delegationId: 'del-1' })
  })

  it('maps provider errors and ignores internal or malformed events', () => {
    expect(
      normalizeMossRealtimeEvent({
        action: 'error',
        data: { error: { code: 'invalid_public_request', message: 'bad request' } }
      })
    ).toEqual({
      kind: 'error',
      code: 'invalid_public_request',
      message: 'bad request'
    })
    expect(normalizeMossRealtimeEvent({ action: 'error', code: 429 })).toEqual({
      kind: 'error',
      code: '429'
    })
    expect(normalizeMossRealtimeEvent({ action: 'session.updated', data: {} })).toBeNull()
    expect(normalizeMossRealtimeEvent({ action: 'session.closed', data: {} })).toBeNull()
    expect(
      normalizeMossRealtimeEvent({ action: 'session.delegation.created', data: {} })
    ).toBeNull()
    expect(normalizeMossRealtimeEvent(null)).toBeNull()
  })
})
