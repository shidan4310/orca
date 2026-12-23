export function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function voiceErrorCodeOf(error: unknown): string {
  if (isRecordValue(error) && typeof error.code === 'string' && error.code.length > 0) {
    return error.code.slice(0, 64)
  }
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'microphone_denied'
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'microphone_not_found'
  }
  return 'voice_call_failed'
}

export function voiceErrorMessageOf(error: unknown): string {
  return error instanceof Error && error.message
    ? error.message.slice(0, 300)
    : 'Voice call failed.'
}
