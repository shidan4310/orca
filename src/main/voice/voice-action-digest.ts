import { createHash } from 'node:crypto'

type VoiceTranscriptDecision = 'confirm' | 'cancel' | null

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function canonical(value: unknown): string {
  if (value === null || value === undefined) {
    return 'null'
  }
  if (typeof value === 'bigint') {
    return JSON.stringify(value.toString())
  }
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`
  }
  if (!isRecord(value)) {
    return JSON.stringify(String(value))
  }
  const record = value
  const entries: string[] = []
  for (const key of Object.keys(record).sort()) {
    const entry = record[key]
    if (entry !== undefined && typeof entry !== 'function' && typeof entry !== 'symbol') {
      entries.push(`${JSON.stringify(key)}:${canonical(entry)}`)
    }
  }
  return `{${entries.join(',')}}`
}

export function voiceActionDigest(params: unknown): string {
  const serialized = canonical(params ?? null)
  return `sha256:${createHash('sha256').update(serialized).digest('hex')}`
}

const CONFIRM_WORDS = new Set([
  '确认',
  '确认执行',
  '确认操作',
  '确定',
  '确定执行',
  'confirm',
  'confirmed'
])
const CANCEL_WORDS = new Set(['取消', '取消操作', '取消执行', '取消确认', 'cancel'])

export function parseVoiceTranscriptDecision(text: string): VoiceTranscriptDecision {
  const normalized = text
    .trim()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[。.!！,，、?？~～]+$/g, '')
    .toLowerCase()
  if (CONFIRM_WORDS.has(normalized)) {
    return 'confirm'
  }
  if (CANCEL_WORDS.has(normalized)) {
    return 'cancel'
  }
  return null
}
