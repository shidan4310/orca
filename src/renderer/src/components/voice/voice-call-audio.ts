import type { Grant } from '@mossai/mosslive/webrtc'
import { useAppStore } from '@/store'
import { openMicrophoneCaptureStream } from '@/components/dictation/microphone-devices'
import { mapSdkReceipt } from './voice-sdk-events'
import type { VoiceMossGrant } from '../../../../shared/realtime-voice/voice-call-types'
import { VOICE_DELEGATION_FOREGROUND_INSTRUCTIONS } from '../../../../shared/realtime-voice/voice-delegation-protocol'
import type {
  VoiceAudioHandles,
  VoiceCallClientDeps,
  VoiceRtcCall,
  VoiceRtcHandlers
} from './voice-call-types'

function isPermissionDenied(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('name' in error)) {
    return false
  }
  const name = String(error.name)
  return name === 'NotAllowedError' || name === 'SecurityError'
}

async function requestMicrophoneWithRecovery(
  voice: ReturnType<typeof readVoiceSettings>
): Promise<MediaStream> {
  const attempt = async (): Promise<MediaStream> =>
    (
      await openMicrophoneCaptureStream({
        preferredDeviceId: voice?.microphoneDeviceId,
        preferredDeviceLabel: voice?.microphoneDeviceLabel,
        getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
        enumerateDevices: navigator.mediaDevices?.enumerateDevices
          ? () => navigator.mediaDevices.enumerateDevices()
          : undefined
      })
    ).stream
  try {
    return await attempt()
  } catch (error) {
    if (!isPermissionDenied(error) || !window.api?.developerPermissions?.request) {
      throw error
    }
    const result = await window.api.developerPermissions.request({ id: 'microphone' })
    if (result.status !== 'granted' && result.status !== 'unsupported') {
      throw error
    }
    return attempt()
  }
}

function readVoiceSettings() {
  return useAppStore.getState().settings?.voice
}

export async function openVoiceAudio(): Promise<VoiceAudioHandles> {
  const audioContext = new AudioContext()
  try {
    await audioContext.resume()
    const stream = await requestMicrophoneWithRecovery(readVoiceSettings())
    return {
      stream,
      audioContext,
      close: () => {
        stream.getTracks().forEach((track) => track.stop())
        if (audioContext.state !== 'closed') {
          void audioContext.close()
        }
      }
    }
  } catch (error) {
    if (audioContext.state !== 'closed') {
      void audioContext.close()
    }
    throw error
  }
}

export async function connectVoiceRtcCall(input: {
  baseUrl: string
  grant: VoiceMossGrant
  stream: MediaStream
  audioContext: AudioContext
  outputMuted: boolean
  handlers: VoiceRtcHandlers
}): Promise<VoiceRtcCall> {
  const { PublicRTCCall } = await import('@mossai/mosslive/webrtc')
  const call = await PublicRTCCall.connect(
    input.baseUrl,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: backend validates the grant protocol/credentials before sending it here.
    input.grant as unknown as Grant,
    {
      stream: input.stream,
      audioContext: input.audioContext,
      outputMuted: input.outputMuted,
      memory_scope: 'session',
      delegation: 'client',
      session: { instructions: VOICE_DELEGATION_FOREGROUND_INSTRUCTIONS },
      getResumeGrant: async ({ sessionId, controlCredential }) => {
        const grant = await input.handlers.getResumeGrant({ sessionId, controlCredential })
        if (grant instanceof Response) {
          return grant
        }
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the backend returns a validated MOSS grant payload.
        return grant as unknown as Grant
      },
      onState: (state, reason) => input.handlers.onState(state, reason),
      onEvent: (event) => input.handlers.onEvent(event)
    }
  )
  return {
    get sessionId() {
      return call.sessionId
    },
    hangup: async () => {
      const receipt = await call.hangup()
      return receipt ? mapSdkReceipt(receipt) : undefined
    },
    resume: () => call.resume(),
    setOutputMuted: (muted) => call.setOutputMuted(muted),
    sendEvent: (event) => call.sendEvent(event)
  }
}

export const productionVoiceCallDeps: Pick<VoiceCallClientDeps, 'openAudio' | 'connect'> = {
  openAudio: openVoiceAudio,
  connect: connectVoiceRtcCall
}
