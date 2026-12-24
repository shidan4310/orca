import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { VoiceBotCallSummaryList } from '../../../../../shared/realtime-voice/voice-call-summary'

const service = vi.hoisted(() => ({ listCallSummaries: vi.fn() }))
vi.mock('../../../../voice/voice-call-service-slot', () => ({
  getVoiceCallService: () => service,
  warmVoiceCallServiceStartup: () => {},
  deleteVoiceCallsForSession: async () => 0,
  deleteVoiceCallsForBot: async () => 0,
  voiceChatOriginsForBot: () => []
}))

import { VOICE_RPC_METHODS } from './voice'

const method = VOICE_RPC_METHODS.find((entry) => entry.name === 'voice.calls.listForBot')!
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only bot id and list membership.
const BOT = { id: 'bot-1', name: 'Atlas' } as Bot

function context(
  caller: { kind: 'desktop' } | { kind: 'local-cli' },
  bots: Bot[] = [BOT],
  enabled = true
) {
  return {
    caller,
    runtime: {
      bots: {
        assertEnabled: () => {
          if (!enabled) {
            throw new Error('bots_disabled')
          }
        },
        list: () => bots
      }
    }
  }
}

describe('voice.calls.listForBot', () => {
  it('returns bounded summaries for an owner desktop caller', async () => {
    const result: VoiceBotCallSummaryList = {
      botId: 'bot-1',
      calls: [
        {
          callId: 'call-1',
          botId: 'bot-1',
          voiceSessionId: 'vs-1',
          startedAt: 100,
          updatedAt: 100,
          endedAt: null,
          durationMs: 1_000,
          state: 'active',
          endReason: null,
          estimatedCostCny: 0,
          delegation: null,
          latestTranscript: null
        }
      ]
    }
    service.listCallSummaries.mockReturnValueOnce(result)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the mocked runtime and caller shape.
    const handlerCtx = context({ kind: 'desktop' }) as never
    await expect(method.handler({ botId: 'bot-1', limit: 5 }, handlerCtx)).resolves.toBe(result)
    expect(service.listCallSummaries).toHaveBeenCalledWith('bot-1', 5)
  })

  it('rejects unknown bots, disabled bots, and non-owner callers', async () => {
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the mocked runtime and caller shape.
      method.handler({ botId: 'missing' }, context({ kind: 'desktop' }, []) as never)
    ).rejects.toMatchObject({ code: 'bot_not_found' })
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handler reads only the mocked runtime and caller shape.
      method.handler({ botId: 'bot-1' }, context({ kind: 'desktop' }, [BOT], false) as never)
    ).rejects.toThrow('bots_disabled')
    await expect(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ownerOnly reads only caller kind.
      method.handler({ botId: 'bot-1' }, context({ kind: 'local-cli' }) as never)
    ).rejects.toBeInstanceOf(Error)
  })
})
