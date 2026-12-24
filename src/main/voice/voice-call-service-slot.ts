import { hasAppEnvironment, getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { resolveMossApiKey } from './moss-credential-commands'
import { MossGrantBroker } from './moss-grant-broker'
import { MossLiveAdapter } from './moss-live-adapter'
import { VoiceCallService } from './voice-call-service'
import type { VoiceActionGate } from './voice-action-gate'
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

export function getVoiceActionGate(): VoiceActionGate | null {
  return slot?.service.actionGate ?? null
}

/** Finalize active voice calls and release timers/watchers when the app or backend host quits. */
export function shutdownVoiceCallService(
  reason: Parameters<VoiceCallService['shutdown']>[0] = 'app_quit'
): void {
  const current = slot
  if (!current) {
    return
  }
  slot = null
  current.service.shutdown(reason)
  current.service.dispose()
  current.store.dispose()
}

export function resetVoiceCallServiceForTests(): void {
  slot?.service.dispose()
  slot?.store.dispose()
  slot = null
}

/** Ends any active call on the voice session and removes its voice rows. */
export async function deleteVoiceCallsForSession(voiceSessionId: string): Promise<number> {
  const current = slot
  if (!current) {
    return 0
  }
  return current.service.deleteVoiceThread(voiceSessionId)
}

export async function deleteVoiceCallsForBot(botId: string): Promise<number> {
  const current = slot
  if (!current) {
    return 0
  }
  return current.service.deleteCallsForBot(botId)
}

export function voiceChatOriginsForBot(
  botId: string
): readonly { voiceSessionId: string; startedAt: number }[] {
  const current = slot
  if (!current) {
    return []
  }
  return current.service
    .listCallsForBot(botId)
    .filter((call) => !call.voiceSessionId.startsWith('voice-call:'))
    .map((call) => ({ voiceSessionId: call.voiceSessionId, startedAt: call.startedAt }))
}
