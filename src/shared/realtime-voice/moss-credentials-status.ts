import type { SecretAtRestProtection } from '../secure-storage/secret-at-rest-protection'

export type MossCredentialsStatus = {
  /** True when a MOSS API key is saved in Orca on this host. */
  apiKeyConfigured: boolean
  /** True when MOSS_API_KEY is present in the host environment as a fallback. */
  envKeyConfigured: boolean
  /** How the saved key sits on disk. */
  apiKeyProtection: SecretAtRestProtection | null
  /** Set when the saved file cannot be opened here. */
  apiKeyUnreadable?: 'sealed-elsewhere' | 'unreadable'
}
