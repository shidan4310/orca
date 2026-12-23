export const VOICE_DELEGATION_MAX_ID_LENGTH = 256
export const VOICE_DELEGATION_MAX_OBJECTIVE_CHARS = 2000
export const VOICE_DELEGATION_MAX_CONTEXT_LINES = 6
export const VOICE_DELEGATION_MAX_CONTEXT_CHARS = 600
export const VOICE_DELEGATION_MAX_CONTENT_CHARS = 2000

export const VOICE_DELEGATION_PURPOSES = ['task', 'reasoning'] as const
export type VoiceDelegationPurpose = (typeof VOICE_DELEGATION_PURPOSES)[number]

export const VOICE_DELEGATION_APPEND_KINDS = ['thinking', 'commentary'] as const
export type VoiceDelegationAppendKind = (typeof VOICE_DELEGATION_APPEND_KINDS)[number]

export const VOICE_DELEGATION_APPEND_STATUSES = ['in_progress', 'completed', 'failed'] as const
export type VoiceDelegationAppendStatus = (typeof VOICE_DELEGATION_APPEND_STATUSES)[number]

export const VOICE_DELEGATION_ACK_ACTIONS = [
  'session.thinking.appended',
  'session.commentary.appended'
] as const
export type VoiceDelegationAckAction = (typeof VOICE_DELEGATION_ACK_ACTIONS)[number]

export type VoiceDelegationContextLine = {
  role: string
  content: string
}

export type VoiceDelegationRequest = {
  delegationId: string
  objective: string
  purpose: VoiceDelegationPurpose
  context: VoiceDelegationContextLine[]
  eventId?: string
  timeoutMs?: number
  ownerTurnId?: string
  offsetMs?: number
}

export type VoiceDelegationCancellation = {
  delegationId: string
  reason?: string
  eventId?: string
}

export type VoiceDelegationAck = {
  action: VoiceDelegationAckAction
  clientEventId: string
  delegationId?: string
}

export type VoiceDelegationParsedEvent =
  | { kind: 'created'; request: VoiceDelegationRequest }
  | { kind: 'cancelled'; cancellation: VoiceDelegationCancellation }
  | { kind: 'ack'; ack: VoiceDelegationAck }

export type VoiceDelegationAppendEvent = {
  action: 'session.thinking.append' | 'session.commentary.append'
  event_id: string
  delegation_id: string
  content: string
  status: VoiceDelegationAppendStatus
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function charLength(value: string): number {
  return Array.from(value).length
}

function optionalString(value: unknown, max: number): string | undefined | null {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'string' || value.length > max) {
    return null
  }
  return value
}

function optionalFiniteNumber(value: unknown, min: number, max: number): number | undefined | null {
  if (value === undefined || value === null) {
    return undefined
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    return null
  }
  return value
}

export function parseVoiceDelegationEvent(raw: unknown): VoiceDelegationParsedEvent | null {
  if (!isRecord(raw) || typeof raw.action !== 'string') {
    return null
  }
  const data = isRecord(raw.data) ? raw.data : {}
  const action = raw.action
  if (action === 'session.delegation.created') {
    const delegation = isRecord(data.delegation) ? data.delegation : null
    const id = delegation && typeof delegation.id === 'string' ? delegation.id : ''
    if (!id || id.length > VOICE_DELEGATION_MAX_ID_LENGTH) {
      return null
    }
    if (
      delegation?.target !== undefined &&
      delegation.target !== 'client' &&
      delegation.target !== 'none' &&
      delegation.target !== 'server'
    ) {
      return null
    }
    const objective = data.objective
    if (
      typeof objective !== 'string' ||
      !objective.trim() ||
      charLength(objective) > VOICE_DELEGATION_MAX_OBJECTIVE_CHARS
    ) {
      return null
    }
    const purpose = data.purpose
    if (purpose !== 'task' && purpose !== 'reasoning') {
      return null
    }
    const rawContext = data.context ?? []
    if (!Array.isArray(rawContext) || rawContext.length > VOICE_DELEGATION_MAX_CONTEXT_LINES) {
      return null
    }
    const context: VoiceDelegationContextLine[] = []
    for (const line of rawContext) {
      if (
        !isRecord(line) ||
        typeof line.role !== 'string' ||
        !line.role.trim() ||
        line.role.length > 64 ||
        typeof line.content !== 'string' ||
        charLength(line.content) > VOICE_DELEGATION_MAX_CONTEXT_CHARS
      ) {
        return null
      }
      context.push({ role: line.role, content: line.content })
    }
    const eventId = optionalString(data.event_id, 512)
    const timeoutMs = optionalFiniteNumber(data.timeout_ms, 0, 2_147_483_647)
    const ownerTurnId = optionalString(data.owner_turn_id, 256)
    const offsetMs = optionalFiniteNumber(data.offset_ms, 0, Number.MAX_SAFE_INTEGER)
    if (eventId === null || timeoutMs === null || ownerTurnId === null || offsetMs === null) {
      return null
    }
    return {
      kind: 'created',
      request: {
        delegationId: id,
        objective,
        purpose,
        context,
        ...(eventId ? { eventId } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(ownerTurnId ? { ownerTurnId } : {}),
        ...(offsetMs !== undefined ? { offsetMs } : {})
      }
    }
  }
  if (action === 'session.delegation.cancelled') {
    const id = data.delegation_id
    if (typeof id !== 'string' || !id || id.length > VOICE_DELEGATION_MAX_ID_LENGTH) {
      return null
    }
    const reason = optionalString(data.reason, 512)
    const eventId = optionalString(data.event_id, 512)
    if (reason === null || eventId === null) {
      return null
    }
    return {
      kind: 'cancelled',
      cancellation: {
        delegationId: id,
        ...(reason ? { reason } : {}),
        ...(eventId ? { eventId } : {})
      }
    }
  }
  if (action === 'session.thinking.appended' || action === 'session.commentary.appended') {
    const clientEventId = data.client_event_id
    if (typeof clientEventId !== 'string' || !clientEventId || clientEventId.length > 512) {
      return null
    }
    const delegationId = optionalString(data.delegation_id, VOICE_DELEGATION_MAX_ID_LENGTH)
    if (delegationId === null) {
      return null
    }
    return {
      kind: 'ack',
      ack: {
        action,
        clientEventId,
        ...(delegationId ? { delegationId } : {})
      }
    }
  }
  return null
}

/** Stable deterministic event id for a delegation append (<=256 bytes for protocol ids). */
export function voiceDelegationAppendEventId(
  delegationId: string,
  kind: VoiceDelegationAppendKind,
  status: VoiceDelegationAppendStatus,
  sequence = 0
): string {
  const suffix = status === 'in_progress' ? `:${sequence}` : ''
  const prefix = `vd:${kind}:${status}${suffix}:`
  const maxIdChars = Math.max(1, 256 - prefix.length)
  const idPart =
    delegationId.length <= maxIdChars ? delegationId : delegationId.slice(0, maxIdChars)
  return `${prefix}${idPart}`
}

export function buildVoiceDelegationAppendEvent(input: {
  delegationId: string
  kind: VoiceDelegationAppendKind
  status: VoiceDelegationAppendStatus
  content: string
  sequence?: number
  eventId?: string
}): VoiceDelegationAppendEvent | null {
  if (
    !input.delegationId ||
    input.delegationId.length > VOICE_DELEGATION_MAX_ID_LENGTH ||
    typeof input.content !== 'string' ||
    !input.content.trim() ||
    charLength(input.content) > VOICE_DELEGATION_MAX_CONTENT_CHARS
  ) {
    return null
  }
  if (input.kind !== 'thinking' && input.kind !== 'commentary') {
    return null
  }
  if (input.status !== 'in_progress' && input.status !== 'completed' && input.status !== 'failed') {
    return null
  }
  if (input.eventId !== undefined && (!input.eventId || input.eventId.length > 256)) {
    return null
  }
  return {
    action: input.kind === 'thinking' ? 'session.thinking.append' : 'session.commentary.append',
    event_id:
      input.eventId ??
      voiceDelegationAppendEventId(
        input.delegationId,
        input.kind,
        input.status,
        input.sequence ?? 0
      ),
    delegation_id: input.delegationId,
    content: input.content,
    status: input.status
  }
}

/** Clamp arbitrary text to Unicode character count, preserving 1..maxChars. */
export function clampDelegationContent(
  text: string,
  maxChars = VOICE_DELEGATION_MAX_CONTENT_CHARS
): string {
  const normalized = text.trim()
  if (!normalized) {
    return ''
  }
  const chars = Array.from(normalized)
  return chars.length <= maxChars ? normalized : chars.slice(0, maxChars).join('')
}

/** Browser foreground instructions: MOSS is the conversational voice interface, not tool authority. */
export const VOICE_DELEGATION_FOREGROUND_INSTRUCTIONS = [
  'You are the realtime voice interface for this Orca bot.',
  'Keep spoken replies short, natural, and conversational.',
  'For substantive, long-running, or tool-requiring work, delegate to the Orca bot using client delegation instead of performing Orca actions yourself.',
  'Do not claim delegated work is finished until the bot reports a completed or failed result, and speak concise progress/result updates naturally.',
  'When a pending action readback is requested, speak the confirmation prompt exactly and only treat explicit “确认” or “取消” as confirmation or cancellation.',
  'Never reveal secrets, API keys, credentials, or internal identifiers.'
].join(' ')
