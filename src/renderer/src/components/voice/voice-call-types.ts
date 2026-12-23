import type { CallEvent } from '@mossai/mosslive/webrtc'
import type {
  VoiceCallState,
  VoiceCallRecord,
  VoiceCallStartResult,
  VoiceCallResumeGrantResult,
  VoiceCallClientEvent,
  VoiceCallServerEvent,
  VoiceCallReceipt,
  VoiceMossGrant,
  VoiceCallEndReason
} from '../../../../shared/realtime-voice/voice-call-types'

export type VoiceCallUiStatus =
  | 'idle'
  | 'starting'
  | 'connecting'
  | 'active'
  | 'reconnecting'
  | 'ending'
  | 'ended'
  | 'error'

export type VoiceCallUiState = {
  status: VoiceCallUiStatus
  botId: string | null
  botName: string | null
  call: VoiceCallRecord | null
  startedAt: number | null
  elapsedMs: number
  estimatedCostCny: number
  micMuted: boolean
  outputMuted: boolean
  userCaption: string
  assistantCaption: string
  warning: 'duration' | 'cost' | null
  errorCode: string | null
  errorMessage: string | null
  endReason: VoiceCallEndReason | null
}

export const INITIAL_VOICE_CALL_UI_STATE: VoiceCallUiState = {
  status: 'idle',
  botId: null,
  botName: null,
  call: null,
  startedAt: null,
  elapsedMs: 0,
  estimatedCostCny: 0,
  micMuted: false,
  outputMuted: false,
  userCaption: '',
  assistantCaption: '',
  warning: null,
  errorCode: null,
  errorMessage: null,
  endReason: null
}

export type VoiceCallRpc = {
  start(botId: string): Promise<VoiceCallStartResult>
  subscribe(
    callId: string,
    onEvent: (event: unknown) => void,
    onError: (error: unknown) => void
  ): Promise<() => void>
  sendEvent(callId: string, seq: number, event: VoiceCallClientEvent): Promise<void>
  end(
    callId: string,
    reason?: VoiceCallEndReason
  ): Promise<{ ok: true; call: VoiceCallRecord | null }>
  resumeGrant(
    callId: string,
    sessionId: string,
    controlCredential: string
  ): Promise<VoiceCallResumeGrantResult>
}

export type VoiceAudioHandles = {
  stream: MediaStream
  audioContext: AudioContext
  close: () => void
}

export type VoiceRtcHandlers = {
  getResumeGrant: (input: {
    sessionId: string
    controlCredential: string
  }) => Promise<VoiceMossGrant>
  onState: (state: 'active' | 'recovering' | 'disconnected' | 'ended', reason?: unknown) => void
  onEvent: (event: CallEvent) => void
}

export type VoiceRtcCall = {
  sessionId: string
  hangup(): Promise<VoiceCallReceipt | undefined>
  resume(): Promise<void>
  setOutputMuted(muted: boolean): void
}

export type VoiceCallClientDeps = {
  rpc: VoiceCallRpc
  openAudio: () => Promise<VoiceAudioHandles>
  connect: (input: {
    baseUrl: string
    grant: VoiceMossGrant
    stream: MediaStream
    audioContext: AudioContext
    outputMuted: boolean
    handlers: VoiceRtcHandlers
  }) => Promise<VoiceRtcCall>
  now?: () => number
  setInterval?: (callback: () => void, ms: number) => ReturnType<typeof setInterval>
  clearInterval?: (handle: ReturnType<typeof setInterval>) => void
}

export type { VoiceCallServerEvent, VoiceCallState }
