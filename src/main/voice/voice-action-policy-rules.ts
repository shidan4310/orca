import type { VoiceActionPolicy } from './voice-action-policy'

export type VoiceActionCategory = 'read' | 'direct' | 'confirm' | 'destructive' | 'deny_external'

const READ_EXACT = new Set([
  'connector.wakeReplyPlace',
  'connector.slackMirror.status',
  'bots.chats',
  'bots.chatTree',
  'bots.activity',
  'bots.roster',
  'bots.asks',
  'bots.connectors',
  'orchestration.inbox',
  'orchestration.check',
  'orchestration.brief',
  'worktree.ps',
  'worktree.previewNestedRemoval',
  'worktree.resolveCallerParent',
  'worktree.resolvePrBase',
  'worktree.resolveMrBase',
  'terminal.agentId',
  'terminal.inspectProcess',
  'terminal.isRunningAgent',
  'terminal.resolveActive',
  'terminal.resolvePane',
  'terminal.resolveIdentity',
  'git.fetch',
  'github.prChecks',
  'github.prCheckDetails',
  'github.prComments',
  'github.prFileContents',
  'github.prForBranch',
  'github.issue',
  'github.rateLimit',
  'github.repoIssueSource',
  'github.repoSlug',
  'github.repoUpstream',
  'github.workItem',
  'github.workItemByOwnerRepo',
  'github.workItemDetails',
  'github.validateAccountBinding',
  'github.project.viewTable',
  'github.project.workItemDetailsBySlug',
  'github.project.resolveRef',
  'gitlab.diagnoseAuth',
  'gitlab.jobTrace',
  'gitlab.todos',
  'linear.issueContext',
  'linear.listCustomViews',
  'linear.listTeamStates',
  'google.bot.connected',
  'google.calendar.suggestTime'
])

const READ_START =
  /^(list|get|show|read|status|state|search|history|details|context|stat|browse|lookup|find|preview|count|inspect)/
const READ_END = /(?:Show|List|Read|Status|Details|History|Search|Context)$/
const READ_CONNECTOR_VERBS = new Set([
  'find',
  'search',
  'read',
  'check',
  'places',
  'list',
  'show',
  'get',
  'whoami'
])

const DIRECT_EXACT = new Set([
  'orchestration.workerStart',
  'orchestration.workerKeepOpen',
  'orchestration.workerAutoClose',
  'orchestration.workerChatTouch',
  'orchestration.workerDockAcknowledge',
  'worktree.create',
  'worktree.set',
  'worktree.activate',
  'worktree.persistSortOrder',
  'worktree.adoptProvisionedRoot',
  'worktree.prefetchCreateBase',
  'folderWorkspace.create',
  'git.createBranch',
  'bots.items.add',
  'bots.items.comment',
  'bots.items.link',
  'bots.items.owner.comment',
  'bots.items.owner.mark',
  'bots.items.owner.opened',
  'bots.items.owner.snooze'
])

const DESTRUCTIVE_EXACT = new Set([
  'worktree.rm',
  'worktree.forceDeleteBranch',
  'worktree.teardownMissingTerminals',
  'worktree.archive',
  'worktree.releaseBotHome',
  'files.delete',
  'bots.delete',
  'bots.chats.close',
  'bots.chat.reset',
  'bots.memory.forget',
  'agentSession.close',
  'agentSession.delete',
  'folderWorkspace.delete',
  'repo.rm',
  'project.deleteSecretBinding',
  'orchestration.workerAbandon',
  'orchestration.workerDockStop',
  'terminal.closeAll',
  'terminal.stopExact',
  'git.push'
])

const DESTRUCTIVE_ACTION =
  /(?:delete|remove|forget|destroy|purge|trash|archive|abort|discard|force|reset|teardown|unlink|disconnect|closeAll|^rm$|Push)/
const CONFIRM_LABELS: Record<string, string> = {
  'orchestration.workerStop': 'Stop worker',
  'orchestration.workerRelease': 'Release worker',
  'orchestration.runStop': 'Stop run',
  'orchestration.workerRetain': 'Retain worker',
  'bots.items.done': 'Mark item done',
  'bots.items.cancel': 'Cancel item',
  'bots.items.set': 'Update item',
  'bots.items.reassign': 'Reassign item',
  'bots.items.owner.status': 'Change item status',
  'worktree.restore': 'Restore worktree',
  'worktree.sleep': 'Put worktree to sleep',
  'worktree.runApprovedSetup': 'Run worktree setup',
  'files.write': 'Write file',
  'files.writeIfUnchanged': 'Write file',
  'files.rename': 'Rename file',
  'files.copy': 'Copy file',
  'files.createFile': 'Create file',
  'files.createDir': 'Create folder',
  'git.commit': 'Commit changes',
  'git.stage': 'Stage changes',
  'git.unstage': 'Unstage changes',
  'terminal.stop': 'Stop terminal',
  'terminal.close': 'Close terminal',
  'terminal.closeTab': 'Close terminal tab',
  'terminal.send': 'Send terminal input',
  'github.mergePR': 'Merge pull request',
  'gitlab.mergeMR': 'Merge merge request',
  'connector.act': 'Send external action'
}

export function isReadAction(method: string, params: Record<string, unknown>): boolean {
  if (method.startsWith('voice.') || READ_EXACT.has(method)) {
    return true
  }
  if (method === 'connector.act') {
    return typeof params.verb === 'string' && READ_CONNECTOR_VERBS.has(params.verb.toLowerCase())
  }
  if (method.startsWith('github.project.') && /list/.test(method)) {
    return true
  }
  if (method.startsWith('linear.agent')) {
    return true
  }
  const action = method.slice(method.lastIndexOf('.') + 1)
  return READ_START.test(action) || READ_END.test(action)
}

export function isExternalWrite(method: string): boolean {
  return (
    method.startsWith('connector.') ||
    method.startsWith('github.') ||
    method.startsWith('gitlab.') ||
    method.startsWith('linear.') ||
    method.startsWith('jira.') ||
    method.startsWith('google.')
  )
}

export function isDirectAction(method: string, params: Record<string, unknown>): boolean {
  if (DIRECT_EXACT.has(method)) {
    return true
  }
  return method === 'bots.items.set' && params.status === undefined && params.force !== true
}

export function isDestructiveAction(method: string, params: Record<string, unknown>): boolean {
  if (DESTRUCTIVE_EXACT.has(method)) {
    return true
  }
  if ((method === 'bots.items.done' || method === 'bots.items.cancel') && params.force === true) {
    return true
  }
  if (method === 'bots.items.set' && params.force === true) {
    return true
  }
  if (method.startsWith('git.') && /push/i.test(method)) {
    return true
  }
  const action = method.slice(method.lastIndexOf('.') + 1)
  return DESTRUCTIVE_ACTION.test(action)
}

export function labelFor(method: string): string {
  return CONFIRM_LABELS[method] ?? `${method} action`
}

export function classifyVoiceAction(method: string, params: unknown): VoiceActionPolicy {
  const p = isRecord(params) ? params : {}
  if (isReadAction(method, p)) {
    return { category: 'read', risk: 'read', requiredSource: null, summary: method }
  }
  if (method === 'github.mergePR' || method === 'gitlab.mergeMR') {
    return {
      category: 'confirm',
      risk: 'mutate',
      requiredSource: 'voice',
      summary: labelFor(method)
    }
  }
  if (isExternalWrite(method)) {
    return {
      category: 'deny_external',
      risk: 'mutate',
      requiredSource: null,
      summary: `External send is disabled for voice calls (${method})`
    }
  }
  if (isDirectAction(method, p)) {
    return { category: 'direct', risk: 'mutate', requiredSource: null, summary: labelFor(method) }
  }
  if (isDestructiveAction(method, p)) {
    return {
      category: 'destructive',
      risk: 'destructive',
      requiredSource: 'ui',
      summary: labelFor(method)
    }
  }
  return {
    category: 'confirm',
    risk: 'mutate',
    requiredSource: 'voice',
    summary: labelFor(method)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
