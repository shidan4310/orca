// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { BotSidebarChats } from './BotSidebarChats'
import type { BotChatTree } from './use-bot-chat-tree'

const mocks = vi.hoisted(() => ({ openBotSession: vi.fn() }))
import type * as BotSessionOpenModule from './bot-session-open'

vi.mock('./bot-session-open', async (importOriginal) => {
  const actual = await importOriginal<typeof BotSessionOpenModule>()
  return { ...actual, openBotSession: mocks.openBotSession }
})

const NOW = 1_800_000_000_000
const HOME_KEY = folderWorkspaceKey('fw-ada')
const bot: Bot = {
  id: 'ada',
  name: 'Ada',
  hostId: 'local',
  folder: 'ada',
  folderWorkspaceId: 'fw-ada',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'home',
  createdAt: 1,
  updatedAt: 1
}

function chat(overrides: Partial<BotChatTreeChat>): BotChatTreeChat {
  return {
    chatId: 'home',
    title: 'Home Chat',
    origin: 'home',
    live: 'idle',
    lastActiveAt: NOW - 60_000,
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

const tree: BotChatTree = {
  chats: [
    chat({ chatId: 'home', tab: true }),
    chat({
      chatId: 'voice-1',
      title: 'Voice call · 12-24 17:41',
      origin: 'voice',
      tab: false,
      lastActiveAt: NOW - 30_000
    }),
    chat({ chatId: 'side-no-tab', title: 'Hidden side chat', origin: 'side', tab: false })
  ],
  workspaceChats: {},
  loadMore: () => {},
  state: 'ready',
  refreshFailed: false,
  landed: true,
  changeUnread: false,
  retry: () => {}
}

const NO_WORKSPACES: Worktree[] = []
const NO_CHILDREN = new Map<string, Worktree[]>()
const NO_STEPS = {}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  useAppStore.setState({
    activeView: 'terminal',
    activeWorkspaceKey: HOME_KEY,
    unifiedTabsByWorktree: {},
    groupsByWorktree: {},
    activeGroupIdByWorktree: {}
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  mocks.openBotSession.mockReset()
})

describe('BotSidebarChats voice thread rows', () => {
  it('renders voice threads even without an open tab and opens their session on click', () => {
    const view = render(
      <ConfirmationDialogProvider>
        <TooltipProvider>
          <BotSidebarChats
            bot={bot}
            tree={tree}
            workspaces={NO_WORKSPACES}
            allWorkspaces={NO_WORKSPACES}
            lineageChildrenByParentIdentity={NO_CHILDREN}
            activeLine={undefined}
            steps={NO_STEPS}
            onStep={() => {}}
            showOlder={false}
            onToggleOlder={() => {}}
            onOpen={() => {}}
          />
        </TooltipProvider>
      </ConfirmationDialogProvider>
    )
    const row = view.container.querySelector<HTMLElement>('[data-bot-sidebar-chat="voice-1"]')
    expect(row).not.toBeNull()
    expect(row?.getAttribute('aria-label')).toContain('Voice call · 12-24 17:41')
    expect(row?.getAttribute('aria-label')).toContain('Voice call')
    expect(view.container.querySelector('[data-bot-sidebar-chat="side-no-tab"]')).toBeNull()
    expect(view.container.querySelector('[data-bot-sidebar-chat="home"]')).not.toBeNull()
    fireEvent.click(row!)
    expect(mocks.openBotSession).toHaveBeenCalledWith(bot, 'voice-1')
  })
})
