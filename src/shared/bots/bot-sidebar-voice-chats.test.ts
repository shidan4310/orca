import { describe, expect, it } from 'vitest'
import type { BotChatTreeChat } from './bot-chat-tree'
import { botSidebarListedChats, groupBotWorkspacesByChat } from './bot-sidebar-chat-groups'
import { buildBotSidebarTree } from './bot-sidebar-tree'

function chat(overrides: Partial<BotChatTreeChat>): BotChatTreeChat {
  return {
    chatId: 'chat-1',
    title: 'Chat',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 100,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

describe('voice threads in bot sidebar lists', () => {
  it('keeps voice threads listed without an open tab, while ordinary side chats still need one', () => {
    const home = chat({ chatId: 'home', origin: 'home', title: 'Home Chat', tab: true })
    const sideWithoutTab = chat({ chatId: 'side-1', tab: false })
    const sideWithTab = chat({ chatId: 'side-2', tab: true })
    const voiceWithoutTab = chat({
      chatId: 'voice-1',
      origin: 'voice',
      title: 'Voice call · 12-24 17:41',
      tab: false
    })
    const closedVoice = chat({
      chatId: 'voice-closed',
      origin: 'voice',
      title: 'Old voice call',
      closed: true
    })
    expect(
      botSidebarListedChats([home, sideWithoutTab, sideWithTab, voiceWithoutTab, closedVoice]).map(
        (entry) => entry.chatId
      )
    ).toEqual(['home', 'side-2', 'voice-1'])
    expect(
      groupBotWorkspacesByChat(
        [home, sideWithoutTab, sideWithTab, voiceWithoutTab, closedVoice],
        [],
        {}
      ).map((group) => group.chat.chatId)
    ).toEqual(['home', 'side-2', 'voice-1'])
  })

  it('builds sidebar rows for voice threads while keeping Home Chat first', () => {
    const voice = chat({
      chatId: 'voice-1',
      origin: 'voice',
      title: 'Voice call · 12-24 17:41',
      tab: false,
      lastActiveAt: 300
    })
    const home = chat({ chatId: 'home', origin: 'home', title: 'Home Chat', tab: true })
    const side = chat({ chatId: 'side-1', title: 'Side chat', tab: true, lastActiveAt: 200 })
    const view = buildBotSidebarTree({
      chats: [voice, home, side],
      workspaces: [],
      workspaceChats: {},
      foldOf: () => 'open',
      stepsOf: () => 0,
      activeLineId: null
    })
    expect(view.chats.map((entry) => [entry.chat.chatId, entry.chat.origin])).toEqual([
      ['home', 'home'],
      ['voice-1', 'voice'],
      ['side-1', 'side']
    ])
  })
})
