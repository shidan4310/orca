import { useEffect, useSyncExternalStore } from 'react'
import { productionVoiceCallDeps } from './voice-call-audio'
import { VoiceCallClient } from './voice-call-client'
import { voiceCallRpc } from './voice-call-rpc'
import type { VoiceCallUiState } from './voice-call-types'

let singleton: VoiceCallClient | null = null

export function getVoiceCallClient(): VoiceCallClient {
  singleton ??= new VoiceCallClient({
    rpc: voiceCallRpc,
    ...productionVoiceCallDeps
  })
  return singleton
}

export function useVoiceCallState(): VoiceCallUiState {
  const client = getVoiceCallClient()
  return useSyncExternalStore(client.subscribe, client.getState, client.getState)
}

export function useVoiceCallClient(): VoiceCallClient {
  const client = getVoiceCallClient()
  useEffect(() => {
    const onWindowLeaving = (): void => {
      void client.hangup('app_quit')
    }
    window.addEventListener('pagehide', onWindowLeaving)
    window.addEventListener('beforeunload', onWindowLeaving)
    return () => {
      window.removeEventListener('pagehide', onWindowLeaving)
      window.removeEventListener('beforeunload', onWindowLeaving)
    }
  }, [client])
  return client
}
