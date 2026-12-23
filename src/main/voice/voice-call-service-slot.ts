import { hasAppEnvironment, getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { resolveMossApiKey } from './moss-credential-commands'
import { MossGrantBroker } from './moss-grant-broker'
import { MossLiveAdapter } from './moss-live-adapter'
import { VoiceCallService } from './voice-call-service'
import { VoiceCallStore, voiceCallStoreFile } from './voice-call-store'

type VoiceCallServiceSlot = {
  userDataPath: string
  store: VoiceCallStore
  service: VoiceCallService
}

let slot: VoiceCallServiceSlot | null = null

/** One service and store per host profile, opening it on first use and recovering orphaned calls. */
export function getVoiceCallService(): VoiceCallService {
  const userDataPath = getAppEnvironment().getPath('userData')
  if (slot?.userDataPath === userDataPath) {
    return slot.service
  }
  slot?.service.dispose()
  slot?.store.dispose()
  const store = VoiceCallStore.open(voiceCallStoreFile(userDataPath))
  const broker = new MossGrantBroker({
    port: new MossLiveAdapter(),
    resolveApiKey: resolveMossApiKey
  })
  const service = new VoiceCallService({ store, broker })
  service.recoverOrphanedCalls()
  slot = { userDataPath, store, service }
  return service
}

/** Called once when a runtime host starts; failure is logged without blocking startup. */
export function warmVoiceCallServiceStartup(): void {
  if (!hasAppEnvironment()) {
    return
  }
  try {
    getVoiceCallService()
  } catch (error) {
    console.warn(
      '[voice] startup recovery failed:',
      error instanceof Error ? error.message : 'unknown error'
    )
  }
}

export function resetVoiceCallServiceForTests(): void {
  slot?.service.dispose()
  slot?.store.dispose()
  slot = null
}
