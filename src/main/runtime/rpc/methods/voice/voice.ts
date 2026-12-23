import { defineMethod } from '../../core'
import { VoiceMossKeySet } from '../../../../../shared/rpc-contract/voice/voice-params'
import {
  assertMossApiKeyOpensHere,
  clearMossApiKeyCredential,
  getMossCredentialsStatus,
  saveMossApiKeyCredential
} from '../../../../voice/moss-credential-commands'

// Presence and protection only; the key never leaves the backend or enters logs.
export const VOICE_RPC_METHODS = [
  defineMethod({
    name: 'voice.mossKey.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: async () => getMossCredentialsStatus()
  }),
  defineMethod({
    name: 'voice.mossKey.set',
    permission: 'settings-write',
    share: 'not-shared',
    params: VoiceMossKeySet,
    handler: async ({ apiKey }) => {
      await assertMossApiKeyOpensHere()
      return saveMossApiKeyCredential(apiKey)
    }
  }),
  defineMethod({
    name: 'voice.mossKey.clear',
    permission: 'settings-write',
    share: 'not-shared',
    params: null,
    handler: async () => clearMossApiKeyCredential()
  })
]
