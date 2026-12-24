import type {
  VoiceCallEndReason,
  VoiceCallRecord,
  VoiceCallState,
  VoiceTranscriptEvent
} from './voice-call-types'

export const VOICE_BOT_CALL_SUMMARY_DEFAULT_LIMIT = 5
export const VOICE_BOT_CALL_SUMMARY_MAX_LIMIT = 20
export const VOICE_CALL_SUMMARY_OBJECTIVE_MAX_CHARS = 220
export const VOICE_CALL_SUMMARY_TEXT_MAX_CHARS = 260

export type VoiceDelegationSummaryStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export type VoiceCallDelegationSummary = {
  delegationId: string | null
  objective: string
  status: VoiceDelegationSummaryStatus
  latestUpdate: string
  updatedAt: number
}

export type VoiceCallSummary = {
  callId: string
  botId: string
  voiceSessionId: string
  startedAt: number
  updatedAt: number
  endedAt: number | null
  durationMs: number
  state: VoiceCallState
  endReason: VoiceCallEndReason | null
  estimatedCostCny: number
  delegation: VoiceCallDelegationSummary | null
  latestTranscript: string | null
}

export type VoiceBotCallSummaryList = {
  botId: string
  calls: VoiceCallSummary[]
}

function compactText(value: string, maxChars: number): string {
  const compact = value
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!compact) {
    return ''
  }
  const chars = Array.from(compact)
  return chars.length <= maxChars
    ? compact
    : `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`
}

type ParsedDelegationLine =
  | { kind: 'started'; body: string }
  | { kind: 'progress'; body: string }
  | { kind: 'completed'; body: string }
  | { kind: 'failed'; body: string }
  | { kind: 'cancelled'; body: string }

function parseDelegationLine(text: string): ParsedDelegationLine | null {
  if (text.startsWith('Delegation started: ')) {
    return { kind: 'started', body: text.slice('Delegation started: '.length) }
  }
  if (text.startsWith('Delegation progress: ')) {
    return { kind: 'progress', body: text.slice('Delegation progress: '.length) }
  }
  if (text.startsWith('Delegation completed: ')) {
    return { kind: 'completed', body: text.slice('Delegation completed: '.length) }
  }
  if (text.startsWith('Delegation failed: ')) {
    return { kind: 'failed', body: text.slice('Delegation failed: '.length) }
  }
  if (text.startsWith('Delegation cancelled')) {
    return {
      kind: 'cancelled',
      body: text.slice('Delegation cancelled'.length).replace(/^[:.\s]+/, '')
    }
  }
  return null
}

function summarizeDelegations(
  transcript: readonly VoiceTranscriptEvent[]
): VoiceCallDelegationSummary | null {
  const byId = new Map<string, VoiceCallDelegationSummary>()
  const order: string[] = []
  for (const event of transcript) {
    if (event.speaker !== 'delegation') {
      continue
    }
    const parsed = parseDelegationLine(event.text)
    if (!parsed) {
      continue
    }
    const key = event.delegationId ?? '__delegation__'
    let entry = byId.get(key)
    if (!entry || parsed.kind === 'started') {
      entry = {
        delegationId: event.delegationId ?? null,
        objective: '',
        status: 'running',
        latestUpdate: '',
        updatedAt: event.at
      }
      byId.set(key, entry)
      if (!order.includes(key)) {
        order.push(key)
      }
    }
    entry.updatedAt = Math.max(entry.updatedAt, event.at)
    if (parsed.kind === 'started') {
      entry.objective = compactText(parsed.body, VOICE_CALL_SUMMARY_OBJECTIVE_MAX_CHARS)
      entry.status = 'running'
      continue
    }
    entry.latestUpdate = compactText(parsed.body, VOICE_CALL_SUMMARY_TEXT_MAX_CHARS)
    if (parsed.kind === 'progress') {
      entry.status = 'running'
    } else if (parsed.kind === 'completed') {
      entry.status = 'completed'
    } else if (parsed.kind === 'failed') {
      entry.status = 'failed'
    } else {
      entry.status = 'cancelled'
    }
  }
  const latestKey = order.at(-1)
  if (!latestKey) {
    return null
  }
  const latest = byId.get(latestKey)
  if (!latest) {
    return null
  }
  if (!latest.objective) {
    latest.objective = latest.latestUpdate
  }
  return latest
}

export function summarizeVoiceCall(
  call: VoiceCallRecord,
  transcript: readonly VoiceTranscriptEvent[],
  now = Date.now()
): VoiceCallSummary {
  let latestTranscript: string | null = null
  for (const event of transcript) {
    if (event.speaker !== 'user' && event.speaker !== 'assistant') {
      continue
    }
    const text = compactText(event.text, VOICE_CALL_SUMMARY_TEXT_MAX_CHARS)
    if (text) {
      latestTranscript = text
    }
  }
  const activeDuration =
    call.endedAt === null ? Math.max(0, now - call.startedAt) : Math.max(0, call.durationMs)
  return {
    callId: call.callId,
    botId: call.botId,
    voiceSessionId: call.voiceSessionId,
    startedAt: call.startedAt,
    updatedAt: call.updatedAt,
    endedAt: call.endedAt,
    durationMs: Math.max(call.durationMs, activeDuration),
    state: call.state,
    endReason: call.endReason,
    estimatedCostCny: call.estimatedCostCny,
    delegation: summarizeDelegations(transcript),
    latestTranscript
  }
}
