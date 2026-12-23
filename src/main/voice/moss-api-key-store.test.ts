import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type * as Os from 'node:os'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'

const homeState = vi.hoisted(() => ({ dir: '' }))

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof Os>()
  return { ...actual, homedir: () => homeState.dir }
})

import {
  MOSS_API_KEY_ENVELOPE_PREFIX,
  clearMossApiKey,
  hasMossApiKey,
  mossApiKeyEnvelopeFile,
  readSavedMossApiKey,
  saveMossApiKey
} from './moss-api-key-store'
import {
  assertMossApiKeyOpensHere,
  clearMossApiKeyCredential,
  getMossCredentialsStatus,
  resolveMossApiKey,
  saveMossApiKeyCredential
} from './moss-credential-commands'

const TEST_KEY = 'moss-test-key-0123456789'
const originalEnv = process.env.MOSS_API_KEY

describe('MossApiKeyStore and credentials', () => {
  beforeEach(() => {
    homeState.dir = mkdtempSync(join(tmpdir(), 'orca-moss-key-'))
    delete process.env.MOSS_API_KEY
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (plaintext) => Buffer.from(`sealed:${plaintext}`, 'utf8'),
      decryptString: (ciphertext) => {
        const text = ciphertext.toString('utf8')
        if (!text.startsWith('sealed:')) {
          throw new Error('foreign ciphertext')
        }
        return text.slice('sealed:'.length)
      },
      describeProtectionGap: () => null
    })
  })

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.MOSS_API_KEY
    } else {
      process.env.MOSS_API_KEY = originalEnv
    }
    _resetSecretStoreForTests()
    vi.restoreAllMocks()
    rmSync(homeState.dir, { recursive: true, force: true })
  })

  it('saves, reports protection, resolves and clears a sealed key without exposing it in status', async () => {
    expect(await getMossCredentialsStatus()).toEqual({
      apiKeyConfigured: false,
      envKeyConfigured: false,
      apiKeyProtection: null,
      apiKeyUnreadable: undefined
    })
    expect(await hasMossApiKey()).toBe(false)
    expect(await resolveMossApiKey()).toBeNull()

    const status = await saveMossApiKeyCredential(` ${TEST_KEY} `)
    expect(status).toMatchObject({
      apiKeyConfigured: true,
      envKeyConfigured: false,
      apiKeyProtection: 'sealed'
    })
    expect(JSON.stringify(status)).not.toContain(TEST_KEY)

    const stored = readFileSync(mossApiKeyEnvelopeFile().path, 'utf8')
    expect(stored.startsWith(`${MOSS_API_KEY_ENVELOPE_PREFIX}encrypted:`)).toBe(true)
    expect(stored).not.toContain(TEST_KEY)
    expect(await readSavedMossApiKey()).toBe(TEST_KEY)
    expect(await resolveMossApiKey()).toEqual({ apiKey: TEST_KEY, source: 'saved' })

    const cleared = await clearMossApiKeyCredential()
    expect(cleared).toMatchObject({
      apiKeyConfigured: false,
      apiKeyProtection: null
    })
    expect(await readSavedMossApiKey()).toBeNull()
  })

  it('falls back to MOSS_API_KEY only when no saved key exists', async () => {
    process.env.MOSS_API_KEY = 'env-moss-key'
    expect(await getMossCredentialsStatus()).toMatchObject({
      apiKeyConfigured: false,
      envKeyConfigured: true,
      apiKeyProtection: null
    })
    expect(await resolveMossApiKey()).toEqual({ apiKey: 'env-moss-key', source: 'env' })

    await saveMossApiKey(TEST_KEY)
    expect(await resolveMossApiKey()).toEqual({ apiKey: TEST_KEY, source: 'saved' })
    await clearMossApiKey()
    expect(await resolveMossApiKey()).toEqual({ apiKey: 'env-moss-key', source: 'env' })

    process.env.MOSS_API_KEY = 'env-moss-key\nsecond-line'
    expect(await resolveMossApiKey()).toBeNull()
  })

  it('refuses save when another app sealed the key but still allows clearing it', async () => {
    const keyPath = mossApiKeyEnvelopeFile().path
    mkdirSync(dirname(keyPath), { recursive: true })
    writeFileSync(
      keyPath,
      `${MOSS_API_KEY_ENVELOPE_PREFIX}encrypted:${Buffer.from('other-app-seal', 'utf8').toString('base64')}`,
      'utf8'
    )
    expect(await getMossCredentialsStatus()).toMatchObject({
      apiKeyConfigured: true,
      apiKeyUnreadable: 'sealed-elsewhere'
    })
    await expect(assertMossApiKeyOpensHere()).rejects.toThrow(
      'The MOSS API key on this computer was saved by another Orca app'
    )
    expect(await clearMossApiKeyCredential()).toMatchObject({ apiKeyConfigured: false })
  })
})
