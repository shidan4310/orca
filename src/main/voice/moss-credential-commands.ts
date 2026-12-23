import {
  clearMossApiKey,
  getMossApiKeyProtection,
  hasMossEnvApiKey,
  hasSavedMossApiKey,
  mossApiKeyEnvelopeFile,
  readMossApiKey,
  saveMossApiKey
} from './moss-api-key-store'
import {
  refuseCredentialSealedElsewhere,
  savedCredentialUnreadable
} from '../credentials/saved-credential-readability'
import type { MossCredentialsStatus } from '../../shared/realtime-voice/moss-credentials-status'

export type ResolvedMossApiKey = {
  apiKey: string
  source: 'saved' | 'env'
}

export async function getMossCredentialsStatus(): Promise<MossCredentialsStatus> {
  const apiKeyConfigured = await hasSavedMossApiKey()
  return {
    apiKeyConfigured,
    envKeyConfigured: hasMossEnvApiKey(),
    apiKeyProtection: await getMossApiKeyProtection(),
    apiKeyUnreadable: apiKeyConfigured
      ? await savedCredentialUnreadable(mossApiKeyEnvelopeFile())
      : undefined
  }
}

/** Reject save when this host cannot open the existing seal; forgetting remains allowed. */
export async function assertMossApiKeyOpensHere(): Promise<void> {
  if ((await savedCredentialUnreadable(mossApiKeyEnvelopeFile())) === 'sealed-elsewhere') {
    refuseCredentialSealedElsewhere('MOSS API key')
  }
}

export async function saveMossApiKeyCredential(key: string): Promise<MossCredentialsStatus> {
  await saveMossApiKey(key)
  return getMossCredentialsStatus()
}

export async function clearMossApiKeyCredential(): Promise<MossCredentialsStatus> {
  await clearMossApiKey()
  return getMossCredentialsStatus()
}

/** Key resolution order: saved Orca key, then MOSS_API_KEY. */
export async function resolveMossApiKey(): Promise<ResolvedMossApiKey | null> {
  const { apiKey, source } = await readMossApiKey()
  return apiKey && source ? { apiKey, source } : null
}
