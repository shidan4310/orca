import { describe, expect, it } from 'vitest'
import { VoiceCallClientEventSchema } from './voice-call-schemas'
import {
  buildVoiceDelegationAppendEvent,
  clampDelegationContent,
  parseVoiceDelegationEvent,
  voiceDelegationAppendEventId,
  VOICE_DELEGATION_FOREGROUND_INSTRUCTIONS
} from './voice-delegation-protocol'

describe('voice delegation protocol', () => {
  it('parses SDK delegation created, cancelled, and ack fixtures', () => {
    expect(
      parseVoiceDelegationEvent({
        kind: 'event',
        action: 'session.delegation.created',
        data: {
          event_id: 'ev-1',
          offset_ms: 12,
          delegation: { id: 'del-1', target: 'client' },
          objective: 'Inspect the build',
          purpose: 'task',
          timeout_ms: 30_000,
          owner_turn_id: 'turn-1',
          context: [{ role: 'user', content: 'Earlier words' }]
        }
      })
    ).toEqual({
      kind: 'created',
      request: {
        delegationId: 'del-1',
        objective: 'Inspect the build',
        purpose: 'task',
        context: [{ role: 'user', content: 'Earlier words' }],
        eventId: 'ev-1',
        timeoutMs: 30_000,
        ownerTurnId: 'turn-1',
        offsetMs: 12
      }
    })
    expect(
      parseVoiceDelegationEvent({
        action: 'session.delegation.cancelled',
        data: { delegation_id: 'del-1', reason: 'user_cancelled', event_id: 'ev-2' }
      })
    ).toEqual({
      kind: 'cancelled',
      cancellation: { delegationId: 'del-1', reason: 'user_cancelled', eventId: 'ev-2' }
    })
    expect(
      parseVoiceDelegationEvent({
        action: 'session.commentary.appended',
        data: { client_event_id: 'evt-1', delegation_id: 'del-1' }
      })
    ).toEqual({
      kind: 'ack',
      ack: {
        action: 'session.commentary.appended',
        clientEventId: 'evt-1',
        delegationId: 'del-1'
      }
    })
  })

  it('ignores unrelated events and rejects malformed or oversized payloads', () => {
    expect(parseVoiceDelegationEvent({ action: 'session.delegation.created', data: {} })).toBeNull()
    expect(
      parseVoiceDelegationEvent({
        action: 'session.delegation.created',
        data: {
          delegation: { id: 'x'.repeat(257) },
          objective: 'ok',
          purpose: 'task'
        }
      })
    ).toBeNull()
    expect(
      parseVoiceDelegationEvent({
        action: 'session.delegation.created',
        data: {
          delegation: { id: 'del-1' },
          objective: 'x'.repeat(2001),
          purpose: 'task'
        }
      })
    ).toBeNull()
    expect(
      parseVoiceDelegationEvent({
        action: 'session.delegation.created',
        data: {
          delegation: { id: 'del-1' },
          objective: 'ok',
          purpose: 'task',
          context: Array.from({ length: 7 }, () => ({ role: 'user', content: 'x' }))
        }
      })
    ).toBeNull()
    expect(
      parseVoiceDelegationEvent({
        action: 'session.delegation.created',
        data: { delegation: { id: 'del-1' }, objective: 'ok', purpose: 'other' }
      })
    ).toBeNull()
    expect(
      parseVoiceDelegationEvent({
        action: 'session.delegation.cancelled',
        data: { delegation_id: '' }
      })
    ).toBeNull()
    expect(parseVoiceDelegationEvent({ action: 'input.transcript.done', data: {} })).toBeNull()
  })

  it('builds stable append events and rejects invalid content', () => {
    const event = buildVoiceDelegationAppendEvent({
      delegationId: 'del-1',
      kind: 'thinking',
      status: 'in_progress',
      content: 'Looking at the build'
    })
    expect(event).toEqual({
      action: 'session.thinking.append',
      event_id: voiceDelegationAppendEventId('del-1', 'thinking', 'in_progress', 0),
      delegation_id: 'del-1',
      content: 'Looking at the build',
      status: 'in_progress'
    })
    expect(
      buildVoiceDelegationAppendEvent({
        delegationId: 'del-1',
        kind: 'commentary',
        status: 'completed',
        content: 'Build is green'
      })
    ).toEqual({
      action: 'session.commentary.append',
      event_id: voiceDelegationAppendEventId('del-1', 'commentary', 'completed'),
      delegation_id: 'del-1',
      content: 'Build is green',
      status: 'completed'
    })
    expect(
      buildVoiceDelegationAppendEvent({
        delegationId: 'del-1',
        kind: 'thinking',
        status: 'in_progress',
        content: '   '
      })
    ).toBeNull()
    expect(
      buildVoiceDelegationAppendEvent({
        delegationId: 'del-1',
        kind: 'commentary',
        status: 'failed',
        content: 'x'.repeat(2001)
      })
    ).toBeNull()
  })

  it('clamps delegated content and keeps foreground instructions away from Orca tools', () => {
    expect(Array.from(clampDelegationContent('😀'.repeat(3), 2)).length).toBe(2)
    expect(clampDelegationContent('  hello  ')).toBe('hello')
    expect(VOICE_DELEGATION_FOREGROUND_INSTRUCTIONS).toContain('delegate')
    expect(VOICE_DELEGATION_FOREGROUND_INSTRUCTIONS).toMatch(/确认/)
  })
})

describe('voice delegation client event schemas', () => {
  it('accepts parsed delegation events and rejects oversized context', () => {
    expect(
      VoiceCallClientEventSchema.safeParse({
        kind: 'delegation_created',
        delegation: {
          delegationId: 'del-1',
          objective: 'Inspect build',
          purpose: 'task',
          context: [{ role: 'user', content: 'hi' }]
        }
      }).success
    ).toBe(true)
    expect(
      VoiceCallClientEventSchema.safeParse({
        kind: 'delegation_created',
        delegation: {
          delegationId: 'del-1',
          objective: 'Inspect build',
          purpose: 'task',
          context: Array.from({ length: 7 }, () => ({ role: 'user', content: 'hi' }))
        }
      }).success
    ).toBe(false)
    expect(
      VoiceCallClientEventSchema.safeParse({
        kind: 'delegation_ack',
        ack: {
          action: 'session.thinking.appended',
          clientEventId: 'evt-1'
        }
      }).success
    ).toBe(true)
  })
})
