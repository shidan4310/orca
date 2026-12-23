import { describe, expect, it } from 'vitest'
import { BotChatTreeReadSchema } from '../../shared/bots/bot-chat-tree-schema'
import type { BotChatBaseBuild } from './bot-chat-tree-base'
import { applyVoiceChatOriginsToBuild } from './bot-chat-voice-origins'

function treeChat(origin: string) {
  return {
    chatId: 'chat-1',
    title: 'Voice call · 12-24 05:30',
    origin,
    live: 'idle',
    lastActiveAt: 1,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
}

describe('voice chat origin', () => {
  it('marks the voice session chat as voice', () => {
    const chat = { origin: 'side' }
    const partial = { chats: new Map([['voice-session-1', chat]]) }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: applyVoiceChatOriginsToBuild reads only the chats map.
    const build = partial as unknown as BotChatBaseBuild
    applyVoiceChatOriginsToBuild(build, [{ voiceSessionId: 'voice-session-1' }])
    expect(chat.origin).toBe('voice')
  })

  it('parses voice origin and salvages unknown origins to side', () => {
    const parsed = BotChatTreeReadSchema.parse({
      chats: [treeChat('voice')],
      workspaceChats: {}
    })
    expect(parsed.chats[0]?.origin).toBe('voice')
    const fallback = BotChatTreeReadSchema.parse({
      chats: [treeChat('future-origin')],
      workspaceChats: {}
    })
    expect(fallback.chats[0]?.origin).toBe('side')
  })
})
