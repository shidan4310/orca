import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { BotChatBaseBuild } from './bot-chat-tree-base'
import type { OrchestrationSessionWorker } from '../../shared/orchestration-session-workers'

/** A worker's row is matched by its pane, else by its terminal handle. */
export function workerStatusEvidence(
  rows: readonly AgentStatusIpcPayload[]
): (worker: OrchestrationSessionWorker) => string {
  const byPane = new Map<string, AgentStatusIpcPayload>()
  const byHandle = new Map<string, AgentStatusIpcPayload>()
  for (const row of rows) {
    byPane.set(row.paneKey, row)
    if (row.terminalHandle) {
      byHandle.set(row.terminalHandle, row)
    }
  }
  const key = (row: AgentStatusIpcPayload | undefined): string =>
    row ? `${row.agentType ?? ''}|${row.connectionId ?? ''}` : ''
  return (worker) =>
    `${key(worker.paneKey ? byPane.get(worker.paneKey) : undefined)}/${key(worker.address ? byHandle.get(worker.address) : undefined)}`
}

export function applyVoiceChatOriginsToBuild(
  build: BotChatBaseBuild,
  voiceSessions: readonly { voiceSessionId: string }[]
): void {
  for (const { voiceSessionId } of voiceSessions) {
    const chat = build.chats.get(voiceSessionId)
    if (chat) {
      chat.origin = 'voice'
    }
  }
}
