import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { VoiceCallRecord } from '../../shared/realtime-voice/voice-call-types'
import type { VoiceDelegationRequest } from '../../shared/realtime-voice/voice-delegation-protocol'

const mocks = vi.hoisted(() => ({
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test replaces host with a minimal mock before each test.
  host: null as unknown as {
    subscribe: ReturnType<typeof vi.fn>
    cancel: ReturnType<typeof vi.fn>
    deps: { store: { requireWritableRecord: ReturnType<typeof vi.fn> } }
  },
  watch: {
    dispose: vi.fn(),
    next: vi.fn()
  },
  sendToSession: vi.fn()
}))

vi.mock('../bots/bot-chat-session', () => ({
  requireStructuredHost: async () => mocks.host,
  runtimeBotChats: () => ({ sendToSession: (...args: unknown[]) => mocks.sendToSession(...args) })
}))
vi.mock('../bots/bot-run-turn-watch', () => ({
  watchBotTurnEnds: () => mocks.watch
}))

import { buildVoiceDelegationPrompt, createVoiceDelegationDriver } from './voice-delegation-driver'

const BOT = { id: 'bot-1', name: 'Atlas' }
const CALL: VoiceCallRecord = {
  callId: 'call-1',
  botId: BOT.id,
  hostId: 'local',
  origin: 'macos-desktop',
  voiceSessionId: '11111111-1111-4111-8111-111111111111',
  mossSessionId: 'moss-1',
  state: 'active',
  caps: { maxDurationMinutes: 15, maxCostCny: 5, cnyPerMinute: 0.5 },
  model: 'moss-live-1.1',
  startedAt: 0,
  updatedAt: 0,
  endedAt: null,
  durationMs: 0,
  estimatedCostCny: 0,
  endReason: null,
  lastErrorCode: null
}
const REQUEST: VoiceDelegationRequest = {
  delegationId: 'del-1',
  objective: 'Inspect the build',
  purpose: 'task',
  context: [{ role: 'user', content: 'The build is red' }]
}

let unsubscribe: ReturnType<typeof vi.fn>
let subscription: { emit: (event: unknown) => void } | null

beforeEach(() => {
  unsubscribe = vi.fn()
  subscription = null
  mocks.watch.dispose = vi.fn()
  mocks.watch.next = vi.fn()
  mocks.sendToSession = vi.fn()
  mocks.host = {
    subscribe: vi.fn(async (input: { emit: (event: unknown) => void }) => {
      subscription = input
      return unsubscribe
    }),
    cancel: vi.fn(async () => {}),
    deps: { store: { requireWritableRecord: vi.fn(() => ({ lease: { runtimeFence: 7 } })) } }
  }
})

function runtime(): OrcaRuntimeService {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the driver reads only the bot list and enabled check.
  return {
    bots: { assertEnabled: () => {}, list: () => [BOT] }
  } as unknown as OrcaRuntimeService
}

function delivered(outcome: Record<string, unknown> = { kind: 'sent', clientMessageId: 'msg-1' }) {
  return {
    sessionId: CALL.voiceSessionId,
    outcome,
    fingerprint: 'fp-1'
  }
}

function ended() {
  const deferred = Promise.withResolvers<unknown>()
  mocks.watch.next.mockReturnValueOnce(deferred.promise)
  return deferred
}

describe('voice delegation driver', () => {
  it('builds the delegated prompt from objective and voice context', () => {
    expect(buildVoiceDelegationPrompt(REQUEST)).toBe(
      'Inspect the build\n\nRecent voice conversation context:\nuser: The build is red'
    )
  })

  it('delivers the turn into the voice session, reports progress, and maps completed and failed results', async () => {
    mocks.sendToSession.mockResolvedValueOnce(delivered())
    const completed = ended()
    const progress: string[] = []
    const handle = await createVoiceDelegationDriver().start({
      runtime: runtime(),
      call: CALL,
      request: REQUEST,
      onProgress: (text) => progress.push(text)
    })
    expect(mocks.sendToSession).toHaveBeenCalledWith(
      BOT.id,
      CALL.voiceSessionId,
      buildVoiceDelegationPrompt(REQUEST)
    )
    expect(mocks.watch.next).toHaveBeenCalledWith({
      sessionId: CALL.voiceSessionId,
      clientMessageId: 'msg-1',
      fingerprint: 'fp-1'
    })
    // Snapshot rows are baseline, never delegated progress.
    subscription!.emit({
      type: 'snapshot',
      page: {
        items: [
          {
            itemId: 'old',
            body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: 'Old' }] }
          }
        ]
      }
    })
    expect(progress).toEqual([])
    subscription!.emit({
      type: 'batch',
      batch: {
        items: [
          {
            itemId: 'a1',
            body: {
              kind: 'message',
              role: 'assistant',
              blocks: [{ type: 'text', text: 'Checking' }]
            }
          },
          { itemId: 't1', body: { kind: 'tool-call', name: 'Bash' } }
        ]
      }
    })
    expect(progress).toEqual(['Checking', 'Using tool: Bash'])
    completed.resolve({ outcome: 'success', message: 'Build is green.' })
    await expect(handle.result).resolves.toEqual({
      status: 'completed',
      result: 'Build is green.'
    })
    expect(unsubscribe).toHaveBeenCalled()
    expect(mocks.watch.dispose).toHaveBeenCalled()

    const failedEnd = ended()
    mocks.sendToSession.mockResolvedValueOnce(delivered())
    const failedHandle = await createVoiceDelegationDriver().start({
      runtime: runtime(),
      call: CALL,
      request: REQUEST,
      onProgress: () => {}
    })
    failedEnd.resolve({ outcome: 'failure', error: 'Provider crash' })
    await expect(failedHandle.result).resolves.toEqual({
      status: 'failed',
      error: 'Provider crash'
    })
  })

  it('reports refused sends and cancels the running turn best-effort', async () => {
    mocks.sendToSession.mockResolvedValueOnce(
      delivered({ kind: 'refused', refusal: { message: 'no' } })
    )
    const refused = await createVoiceDelegationDriver().start({
      runtime: runtime(),
      call: CALL,
      request: REQUEST,
      onProgress: () => {}
    })
    await expect(refused.result).resolves.toEqual({
      status: 'failed',
      error: 'The bot refused the delegated task.'
    })

    mocks.sendToSession.mockResolvedValueOnce(delivered())
    const pending = ended()
    const handle = await createVoiceDelegationDriver().start({
      runtime: runtime(),
      call: CALL,
      request: REQUEST,
      onProgress: () => {}
    })
    await handle.cancel('user_cancelled')
    expect(mocks.watch.dispose).toHaveBeenCalled()
    expect(mocks.host.cancel).toHaveBeenCalledWith(
      { callerKey: 'voice-delegation:del-1' },
      expect.objectContaining({
        envelope: expect.objectContaining({
          sessionId: CALL.voiceSessionId,
          expectedRuntimeFence: 7
        })
      })
    )
    pending.resolve({ outcome: 'success', message: 'ignored' })
    await expect(handle.result).resolves.toEqual({ status: 'cancelled' })
  })
})
