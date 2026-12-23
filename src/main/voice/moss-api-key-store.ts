import { createEncryptedApiKeyFileStore } from '../credentials/encrypted-api-key-file-store'

export const MOSS_API_KEY_ENVELOPE_PREFIX = 'orca-moss-api-key:v1:'

const mossApiKeyStore = createEncryptedApiKeyFileStore({
  fileName: 'moss-api-key.enc',
  envelopePrefix: MOSS_API_KEY_ENVELOPE_PREFIX,
  providerLabel: 'MOSS',
  logScope: 'voice'
})

export function mossApiKeyEnvelopeFile() {
  return mossApiKeyStore.envelopeFile()
}

export function hasSavedMossApiKey(): Promise<boolean> {
  return mossApiKeyStore.has()
}

export function getMossApiKeyProtection() {
  return mossApiKeyStore.protection()
}

export function hasMossEnvApiKey(): boolean {
  return Boolean(readMossEnvApiKey())
}

export function readMossEnvApiKey(): string | null {
  const value = process.env.MOSS_API_KEY?.trim()
  return value && !/[\r\n]/.test(value) ? value : null
}

/** True when either a saved Orca key or MOSS_API_KEY in the host environment is available. */
export async function hasMossApiKey(): Promise<boolean> {
  return (await hasSavedMossApiKey()) || hasMossEnvApiKey()
}

export async function saveMossApiKey(key: string): Promise<void> {
  const trimmed = key.trim()
  if (!trimmed) {
    throw new Error('MOSS API key is required')
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new Error('MOSS API key must be a single line')
  }
  await mossApiKeyStore.save(trimmed)
}

export function readSavedMossApiKey(): Promise<string | null> {
  return mossApiKeyStore.read()
}

/** Saved Orca key takes priority over MOSS_API_KEY; unreadable saved keys throw rather than falling back silently. */
export async function readMossApiKey(): Promise<{
  apiKey: string | null
  source: 'saved' | 'env' | null
}> {
  const saved = await readSavedMossApiKey()
  if (saved) {
    return { apiKey: saved, source: 'saved' }
  }
  const fromEnv = readMossEnvApiKey()
  return fromEnv ? { apiKey: fromEnv, source: 'env' } : { apiKey: null, source: null }
}

export function clearMossApiKey(): Promise<void> {
  return mossApiKeyStore.clear()
}
