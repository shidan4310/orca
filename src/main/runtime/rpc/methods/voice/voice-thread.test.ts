import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { VoiceThreadHistory } from '../../../../../shared/realtime-voice/voice-call-types'
import { VoiceCallError } from '../../../../voice/voice-call-error'

const service = vi.hoisted(() => ({ readThread: vi.fn() }))
vi.mock('../../../../voice/voice-call-service-slot', () => ({
  getVoiceCallService: () => service,
  warmVoiceCallServiceStartup: () => {},
  deleteVoiceCallsForSession: async () => 0,
  deleteVoiceCallsForBot: async () => 0,
  voiceChatOriginsForBot: () => []
}))

import { VOICE_RPC_METHODS } from './voice'

const method = VOICE_RPC_METHODS.find((entry) => entry.name === 'voice.thread.get')!
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only bot id and list membership.
const BOT = { id: 'bot-1', name: 'Atlas' } as Bot

function context(caller: { kind: 'desktop' } | { kind: 'local-cli' }, bots: Bot[] = [BOT]) {
  return {
    caller,
    runtime: {
      bots: {
        assertEnabled: () => {},
        list: () => bots
      }
    }
  }
}

describe('voice.thread.get', () => {
  it('reads the thread for the owning bot', async () => {
    const history: VoiceThreadHistory = { botId: 'bot-1', voiceSessionId: 'voice-1', calls: [] }
    service.readThread.mockReturnValueOnce(history)
    const ctx = context({ kind: 'desktop' })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the mocked runtime and caller shape.
    const handlerCtx = ctx as never
    await expect(
      method.handler({ botId: 'bot-1', sessionId: 'voice-1' }, handlerCtx)
    ).resolves.toBe(history)
    expect(service.readThread).toHaveBeenCalledWith('bot-1', 'voice-1')
  })

  it('rejects unknown bots and agent callers', async () => {
    await expect(
      method.handler(
        { botId: 'missing', sessionId: 'voice-1' },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the mocked runtime and caller shape.
        context({ kind: 'desktop' }, []) as never
      )
    ).rejects.toMatchObject({ code: 'bot_not_found' })
    await expect(
      method.handler(
        { botId: 'bot-1', sessionId: 'voice-1' },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ownerOnly reads only caller kind.
        context({ kind: 'local-cli' }) as never
      )
    ).rejects.toBeInstanceOf(Error)
    expect(VoiceCallError).toBeDefined()
  })
})
