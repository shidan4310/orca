import { describe, expect, it, vi } from 'vitest'
import type { VoiceCallClientEvent } from '../../../../shared/realtime-voice/voice-call-types'
import type { VoiceDelegationAppendEvent } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import { buildVoiceDelegationAppendEvent } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import { VoiceDelegationClientBridge } from './voice-delegation-client'
import type { VoiceRtcCall } from './voice-call-types'

function append(overrides: Partial<Parameters<typeof buildVoiceDelegationAppendEvent>[0]> = {}) {
  const event = buildVoiceDelegationAppendEvent({
    delegationId: 'del-1',
    kind: 'thinking',
    status: 'in_progress',
    content: 'Working',
    ...overrides
  })
  if (!event) {
    throw new Error('invalid fixture')
  }
  return event
}

function setup(options: { open?: boolean } = {}) {
  const backend: VoiceCallClientEvent[] = []
  let open = options.open ?? true
  let rtc: { sendEvent: ReturnType<typeof vi.fn> } | null = { sendEvent: vi.fn(() => true) }
  const bridge = new VoiceDelegationClientBridge({
    sendToBackend: (event) => backend.push(event),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: bridge only calls sendEvent on the RTC wrapper.
    getRtc: () => rtc as unknown as VoiceRtcCall | null,
    isCallOpen: () => open
  })
  return {
    bridge,
    backend,
    getRtc: () => rtc,
    setRtc: (next: typeof rtc) => {
      rtc = next
    },
    setOpen: (next: boolean) => {
      open = next
    }
  }
}

const CREATED = {
  kind: 'event',
  action: 'session.delegation.created',
  data: {
    delegation: { id: 'del-1', target: 'client' },
    objective: 'Check the build',
    purpose: 'task',
    context: [{ role: 'user', content: 'Build is red' }]
  }
}

describe('VoiceDelegationClientBridge', () => {
  it('forwards created and cancelled SDK events once and ignores malformed frames', () => {
    const h = setup()
    expect(h.bridge.handleSdkEvent(CREATED)).toBe(true)
    expect(h.bridge.handleSdkEvent(CREATED)).toBe(true)
    expect(
      h.bridge.handleSdkEvent({
        action: 'session.delegation.cancelled',
        data: { delegation_id: 'del-1' }
      })
    ).toBe(true)
    expect(h.bridge.handleSdkEvent({ action: 'input.transcript.done', data: {} })).toBe(false)
    expect(h.bridge.handleSdkEvent({ action: 'session.delegation.created', data: {} })).toBe(false)
    expect(h.backend).toEqual([
      {
        kind: 'delegation_created',
        delegation: {
          delegationId: 'del-1',
          objective: 'Check the build',
          purpose: 'task',
          context: [{ role: 'user', content: 'Build is red' }]
        }
      },
      {
        kind: 'delegation_cancelled',
        cancellation: { delegationId: 'del-1' }
      }
    ])
  })

  it('queues backend appends until RTC is ready, dedupes by event id, and forwards SDK acks', () => {
    const h = setup()
    h.setRtc(null)
    const first = append({ content: 'First progress' })
    h.bridge.handleBackendAppend(first)
    h.bridge.handleBackendAppend(first)
    expect(h.backend).toEqual([])
    const rtc = { sendEvent: vi.fn(() => true) }
    h.setRtc(rtc)
    h.bridge.flush()
    expect(rtc.sendEvent).toHaveBeenCalledTimes(1)
    expect(rtc.sendEvent).toHaveBeenCalledWith(first)

    expect(
      h.bridge.handleSdkEvent({
        action: 'session.thinking.appended',
        data: { client_event_id: first.event_id, delegation_id: 'del-1' }
      })
    ).toBe(true)
    expect(h.backend.at(-1)).toEqual({
      kind: 'delegation_ack',
      ack: {
        action: 'session.thinking.appended',
        clientEventId: first.event_id,
        delegationId: 'del-1'
      }
    })
    h.bridge.flush()
    expect(rtc.sendEvent).toHaveBeenCalledTimes(1)
    h.bridge.handleBackendAppend(first)
    expect(rtc.sendEvent).toHaveBeenCalledTimes(1)
  })

  it('retries an append when the RTC send fails or throws, and drops everything after close', () => {
    const h = setup()
    const event = append({ content: 'Retry me' })
    h.getRtc()!.sendEvent.mockReturnValueOnce(false)
    h.bridge.handleBackendAppend(event)
    expect(h.getRtc()!.sendEvent).toHaveBeenCalledTimes(1)
    h.bridge.flush()
    expect(h.getRtc()!.sendEvent).toHaveBeenCalledTimes(2)
    h.getRtc()!.sendEvent.mockImplementationOnce(() => {
      throw new Error('channel unavailable')
    })
    h.bridge.handleBackendAppend(
      append({ kind: 'commentary', status: 'completed', content: 'Done' })
    )
    expect(h.backend).toEqual([])

    h.setOpen(false)
    const before = h.getRtc()!.sendEvent.mock.calls.length
    h.bridge.handleBackendAppend(append({ content: 'Never sent' }))
    h.bridge.flush()
    expect(h.getRtc()!.sendEvent).toHaveBeenCalledTimes(before)
    h.bridge.handleSdkEvent(CREATED)
    expect(h.backend).toEqual([])
  })

  it('does not resend an append after a duplicate backend event during an already sent attempt', () => {
    const h = setup()
    const event: VoiceDelegationAppendEvent = append({ content: 'Once' })
    h.bridge.handleBackendAppend(event)
    h.bridge.handleBackendAppend({ ...event })
    expect(h.getRtc()!.sendEvent).toHaveBeenCalledTimes(1)
  })
})
