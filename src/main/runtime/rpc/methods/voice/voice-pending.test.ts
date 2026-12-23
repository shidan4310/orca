import { describe, expect, it, vi } from 'vitest'
import type { VoicePendingAction } from '../../../../../shared/realtime-voice/voice-call-types'
import { InvalidArgumentError } from '../../core'

const service = vi.hoisted(() => ({ decidePendingAction: vi.fn() }))
vi.mock('../../../../voice/voice-call-service-slot', () => ({
  getVoiceCallService: () => service,
  warmVoiceCallServiceStartup: () => {},
  deleteVoiceCallsForSession: async () => 0,
  deleteVoiceCallsForBot: async () => 0,
  voiceChatOriginsForBot: () => [],
  getVoiceActionGate: () => null
}))

import { VoicePendingActionDecide } from '../../../../../shared/rpc-contract/voice/voice-params'
import { VOICE_RPC_METHODS } from './voice'

const method = VOICE_RPC_METHODS.find((entry) => entry.name === 'voice.pending.decide')!
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only action id and decision from this literal.
const ACTION = { id: 'pending-1', decisionSource: 'ui' } as VoicePendingAction

describe('voice.pending.decide', () => {
  it('lets only the owner desktop window approve or deny a pending action', async () => {
    service.decidePendingAction.mockReturnValueOnce(ACTION)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the desktop caller shape.
    const desktop = { caller: { kind: 'desktop' } } as never
    await expect(
      method.handler({ actionId: 'pending-1', decision: 'approved' }, desktop)
    ).resolves.toEqual({ action: ACTION })
    expect(service.decidePendingAction).toHaveBeenCalledWith('pending-1', 'approved')

    for (const ctx of [
      { caller: { kind: 'local-cli' } },
      { caller: { kind: 'paired-device', deviceId: 'phone-1' } },
      { caller: { kind: 'desktop' }, plugin: { key: 'p', name: 'Plugin' } }
    ]) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: auth gate reads only caller and plugin shape.
      const handlerCtx = ctx as never
      await expect(
        method.handler({ actionId: 'pending-1', decision: 'approved' }, handlerCtx)
      ).rejects.toBeInstanceOf(InvalidArgumentError)
    }
    expect(service.decidePendingAction).toHaveBeenCalledTimes(1)
  })

  it('does not accept a client-supplied decision source', () => {
    expect(
      VoicePendingActionDecide.safeParse({
        actionId: 'pending-1',
        decision: 'approved',
        source: 'ui'
      }).success
    ).toBe(false)
  })
})
