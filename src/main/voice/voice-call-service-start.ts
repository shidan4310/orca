import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import {
  MOSS_REALTIME_MODEL,
  type VoiceCallRecord,
  type VoiceCallStartResult
} from '../../shared/realtime-voice/voice-call-types'
import {
  resolveEffectiveRealtimeVoiceConfig,
  type RealtimeVoiceSettings
} from '../../shared/realtime-voice/voice-settings'
import type { MossGrantBroker } from './moss-grant-broker'
import type { MossSessionGrantResult } from './moss-realtime-port'
import { MossRealtimeError } from './moss-realtime-port'
import { VoiceCallError } from './voice-call-error'
import { scheduleCapCheck } from './voice-call-lifecycle'
import { runtimeFor, type VoiceCallRuntimeContext } from './voice-call-runtime-state'
import type { VoiceCallStore } from './voice-call-store'

type VoiceCallBroker = Pick<
  MossGrantBroker,
  'hasApiKey' | 'createSessionGrant' | 'createResumeGrant'
>

export type StartVoiceCallBot = Pick<Bot, 'id' | 'hostId' | 'name' | 'paused' | 'realtimeVoice'>

export type StartVoiceCallInput = {
  bot: StartVoiceCallBot
  settings: RealtimeVoiceSettings | undefined
  createVoiceSession?: () => Promise<string>
  discardVoiceSession?: (sessionId: string) => Promise<void> | void
  signal?: AbortSignal
}

export type VoiceCallStartContext = {
  store: VoiceCallStore
  broker: VoiceCallBroker
  runtime: VoiceCallRuntimeContext
  platform: NodeJS.Platform
  apiBaseUrl: string
}

function cancelledStart(): VoiceCallError {
  return new VoiceCallError('voice_start_cancelled')
}

function isStartCancelled(error: unknown): boolean {
  return error instanceof VoiceCallError && error.code === 'voice_start_cancelled'
}

async function waitUnlessAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise
  }
  if (signal.aborted) {
    throw cancelledStart()
  }
  return new Promise<T>((resolve, reject) => {
    const abort = (): void => reject(cancelledStart())
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      }
    )
  })
}

function finishFailedStart(
  ctx: VoiceCallStartContext,
  callId: string,
  endReason: VoiceCallRecord['endReason'] & string,
  lastErrorCode: string
): void {
  ctx.store.finishCall(callId, {
    endReason,
    endedAt: ctx.runtime.now(),
    durationMs: 0,
    estimatedCostCny: 0,
    lastErrorCode
  })
}

function discardLateSession(input: StartVoiceCallInput, sessionPromise: Promise<string>): void {
  void sessionPromise
    .then((sessionId) => input.discardVoiceSession?.(sessionId))
    .catch(() => undefined)
}

export async function startVoiceCall(
  ctx: VoiceCallStartContext,
  input: StartVoiceCallInput
): Promise<VoiceCallStartResult> {
  if (ctx.platform !== 'darwin') {
    throw new VoiceCallError('voice_not_macos')
  }
  const effective = resolveEffectiveRealtimeVoiceConfig({
    global: input.settings,
    bot: input.bot
  })
  if (!effective.enabled) {
    throw new VoiceCallError('voice_disabled')
  }
  if (input.bot.paused) {
    throw new VoiceCallError('voice_bot_paused')
  }
  if (input.signal?.aborted) {
    throw cancelledStart()
  }
  if (!(await waitUnlessAborted(ctx.broker.hasApiKey(), input.signal))) {
    throw new VoiceCallError('voice_key_missing')
  }
  if (input.signal?.aborted) {
    throw cancelledStart()
  }
  if (ctx.store.getActiveCallForBot(input.bot.id)) {
    throw new VoiceCallError('voice_call_active')
  }
  const now = ctx.runtime.now()
  const callId = randomUUID()
  const record: VoiceCallRecord = {
    callId,
    botId: input.bot.id,
    hostId: input.bot.hostId,
    origin: 'macos-desktop',
    voiceSessionId: `voice-call:${callId}`,
    mossSessionId: null,
    state: 'starting',
    caps: effective.caps,
    model: effective.model || MOSS_REALTIME_MODEL,
    startedAt: now,
    updatedAt: now,
    endedAt: null,
    durationMs: 0,
    estimatedCostCny: 0,
    endReason: null,
    lastErrorCode: null
  }
  if (!ctx.store.createCall(record)) {
    throw new VoiceCallError('voice_call_active')
  }
  let grantResult: MossSessionGrantResult
  try {
    grantResult = await waitUnlessAborted(
      ctx.broker.createSessionGrant({
        botId: input.bot.id,
        voiceSessionId: record.voiceSessionId,
        model: record.model,
        ...(input.signal ? { signal: input.signal } : {})
      }),
      input.signal
    )
  } catch (error) {
    if (isStartCancelled(error) || input.signal?.aborted) {
      finishFailedStart(ctx, callId, 'renderer_lost', 'voice_start_cancelled')
      throw cancelledStart()
    }
    const code = error instanceof MossRealtimeError ? error.code.slice(0, 128) : 'grant_failed'
    finishFailedStart(ctx, callId, 'provider_error', code)
    if (error instanceof MossRealtimeError && error.code === 'moss_api_key_missing') {
      throw new VoiceCallError('voice_key_missing')
    }
    if (error instanceof MossRealtimeError && error.code === 'moss_api_key_unreadable') {
      throw new VoiceCallError('voice_key_unreadable')
    }
    throw new VoiceCallError('voice_grant_failed')
  }
  if (input.signal?.aborted) {
    finishFailedStart(ctx, callId, 'renderer_lost', 'voice_start_cancelled')
    throw cancelledStart()
  }
  if (input.createVoiceSession) {
    let sessionPromise: Promise<string>
    try {
      sessionPromise = input.createVoiceSession()
    } catch {
      finishFailedStart(ctx, callId, 'provider_error', 'voice_session_failed')
      throw new VoiceCallError('voice_session_failed')
    }
    let sessionId: string
    try {
      sessionId = await waitUnlessAborted(sessionPromise, input.signal)
    } catch (error) {
      if (isStartCancelled(error) || input.signal?.aborted) {
        discardLateSession(input, sessionPromise)
        finishFailedStart(ctx, callId, 'renderer_lost', 'voice_start_cancelled')
        throw cancelledStart()
      }
      finishFailedStart(ctx, callId, 'provider_error', 'voice_session_failed')
      throw new VoiceCallError('voice_session_failed')
    }
    if (input.signal?.aborted) {
      try {
        await input.discardVoiceSession?.(sessionId)
      } catch {
        // Discard is best effort; the call lock is still released below.
      }
      finishFailedStart(ctx, callId, 'renderer_lost', 'voice_start_cancelled')
      throw cancelledStart()
    }
    ctx.store.updateVoiceSessionId(callId, sessionId, ctx.runtime.now())
  }
  runtimeFor(ctx.runtime, callId)
  scheduleCapCheck(ctx.runtime, callId)
  return {
    call: ctx.store.getCall(callId) ?? record,
    botName: input.bot.name,
    grant: grantResult.grant,
    model: grantResult.model,
    apiBaseUrl: ctx.apiBaseUrl
  }
}
