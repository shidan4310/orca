import { describe, expect, it } from 'vitest'
import type { VoicePendingAction } from '../../../../shared/realtime-voice/voice-call-types'
import {
  buildPendingReadbackEvent,
  pendingReadbackText,
  VoicePendingReadbackTracker
} from './voice-pending-readback'

function action(overrides: Partial<VoicePendingAction> = {}): VoicePendingAction {
  return {
    id: 'pending-1',
    callId: 'call-1',
    botId: 'bot-1',
    voiceSessionId: 'voice-session-1',
    turnId: null,
    kind: 'files.write',
    risk: 'mutate',
    summary: 'Write file',
    argsDigest: 'sha256:secret-digest',
    requiredSource: 'voice',
    expiresAt: 60_000,
    status: 'pending',
    decisionSource: null,
    decidedAt: null,
    executedAt: null,
    error: null,
    createdAt: 0,
    updatedAt: 0,
    ...overrides
  }
}

describe('voice pending readback', () => {
  it('speaks the gate summary with the exact confirmation words for voice actions', () => {
    const text = pendingReadbackText(action({ summary: 'Write notes.md' }))
    expect(text).toBe('待确认操作：Write notes.md。请说“确认”或“取消”。')
    expect(
      pendingReadbackText(action({ summary: 'Delete old worktree', requiredSource: 'ui' }))
    ).toBe('待确认操作：Delete old worktree。请在屏幕上点击确认或取消。')
  })

  it('clamps long summaries to the 2000-character speech limit and never includes internals', () => {
    const text = pendingReadbackText(action({ summary: '长'.repeat(3_000) }))
    expect(Array.from(text).length).toBeLessThanOrEqual(2000)
    expect(text).not.toContain('secret-digest')
    expect(text.endsWith('请说“确认”或“取消”。')).toBe(true)
  })

  it('builds the supported response.create readback event and skips resolved actions', () => {
    expect(buildPendingReadbackEvent(action())).toEqual({
      action: 'response.create',
      event_id: 'voice-readback-pending-1',
      response: {
        speech: '待确认操作：Write file。请说“确认”或“取消”。',
        interrupt: true
      }
    })
    expect(buildPendingReadbackEvent(action({ status: 'approved' }))).toBeNull()
    expect(buildPendingReadbackEvent(action({ status: 'denied' }))).toBeNull()
  })

  it('dedupes by action id and transition, and can reset or retry after an unsent attempt', () => {
    const tracker = new VoicePendingReadbackTracker()
    expect(tracker.take(action())).not.toBeNull()
    expect(tracker.take(action())).toBeNull()
    expect(tracker.take(action({ id: 'pending-2' }))).not.toBeNull()
    expect(tracker.take(action({ status: 'executed' }))).toBeNull()
    tracker.forget('pending-1')
    expect(tracker.take(action())).not.toBeNull()
    tracker.reset()
    expect(tracker.take(action())).not.toBeNull()
  })
})
