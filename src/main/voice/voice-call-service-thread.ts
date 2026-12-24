import type {
  VoiceCallRecord,
  VoiceThreadHistory
} from '../../shared/realtime-voice/voice-call-types'
import { VoiceCallError } from './voice-call-error'
import { clearRuntimeTimers, type VoiceCallRuntimeContext } from './voice-call-runtime-state'
import type { VoiceCallStore } from './voice-call-store'

export function readVoiceThread(
  store: VoiceCallStore,
  botId: string,
  voiceSessionId: string
): VoiceThreadHistory {
  const calls = store
    .listCallsForVoiceSession(voiceSessionId)
    .filter((call) => call.botId === botId)
  if (calls.length === 0) {
    throw new VoiceCallError('voice_thread_not_found')
  }
  return {
    botId,
    voiceSessionId,
    calls: calls.map((call) => ({
      call,
      transcript: store.listTranscriptEvents(call.callId),
      pendingActions: store.listPendingActions(call.callId),
      audit: store.listActionAudit(call.callId)
    }))
  }
}

type EndCall = (input: { callId: string; reason?: 'user_hangup' }) => Promise<unknown>

export async function deleteVoiceThreadRecords(
  store: VoiceCallStore,
  runtime: VoiceCallRuntimeContext,
  endCall: EndCall,
  voiceSessionId: string
): Promise<number> {
  for (const call of store.listCallsForVoiceSession(voiceSessionId)) {
    await cleanupCall(runtime, endCall, call)
  }
  return store.deleteCallsForVoiceSession(voiceSessionId)
}

export async function deleteVoiceBotRecords(
  store: VoiceCallStore,
  runtime: VoiceCallRuntimeContext,
  endCall: EndCall,
  botId: string
): Promise<number> {
  for (const call of store.listActiveCalls().filter((entry) => entry.botId === botId)) {
    await cleanupCall(runtime, endCall, call)
  }
  return store.deleteCallsForBot(botId)
}

async function cleanupCall(
  runtime: VoiceCallRuntimeContext,
  endCall: EndCall,
  call: VoiceCallRecord
): Promise<void> {
  if (call.endedAt === null) {
    await endCall({ callId: call.callId, reason: 'user_hangup' }).catch(() => undefined)
  }
  const state = runtime.runtimes.get(call.callId)
  if (state) {
    clearRuntimeTimers(runtime, state)
    runtime.runtimes.delete(call.callId)
  }
}

export async function deleteServiceVoiceThread(
  store: VoiceCallStore,
  runtime: VoiceCallRuntimeContext,
  voiceSessionId: string,
  stopCall: (callId: string) => void,
  endCall: EndCall
): Promise<number> {
  for (const call of store.listCallsForVoiceSession(voiceSessionId)) {
    stopCall(call.callId)
  }
  return deleteVoiceThreadRecords(store, runtime, endCall, voiceSessionId)
}

export async function deleteServiceVoiceBot(
  store: VoiceCallStore,
  runtime: VoiceCallRuntimeContext,
  botId: string,
  stopCall: (callId: string) => void,
  endCall: EndCall
): Promise<number> {
  for (const call of store.listCallsForBot(botId, 100_000)) {
    stopCall(call.callId)
  }
  return deleteVoiceBotRecords(store, runtime, endCall, botId)
}
