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
}

export type VoiceCallStartContext = {
  store: VoiceCallStore
  broker: VoiceCallBroker
  runtime: VoiceCallRuntimeContext
  platform: NodeJS.Platform
  apiBaseUrl: string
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
  if (!(await ctx.broker.hasApiKey())) {
    throw new VoiceCallError('voice_key_missing')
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
  let grantResult
  try {
    grantResult = await ctx.broker.createSessionGrant({
      botId: input.bot.id,
      voiceSessionId: record.voiceSessionId,
      model: record.model
    })
  } catch (error) {
    const code = error instanceof MossRealtimeError ? error.code.slice(0, 128) : 'grant_failed'
    ctx.store.finishCall(callId, {
      endReason: 'provider_error',
      endedAt: ctx.runtime.now(),
      durationMs: 0,
      estimatedCostCny: 0,
      lastErrorCode: code
    })
    if (error instanceof MossRealtimeError && error.code === 'moss_api_key_missing') {
      throw new VoiceCallError('voice_key_missing')
    }
    if (error instanceof MossRealtimeError && error.code === 'moss_api_key_unreadable') {
      throw new VoiceCallError('voice_key_unreadable')
    }
    throw new VoiceCallError('voice_grant_failed')
  }
  if (input.createVoiceSession) {
    try {
      const sessionId = await input.createVoiceSession()
      ctx.store.updateVoiceSessionId(callId, sessionId, ctx.runtime.now())
    } catch {
      ctx.store.finishCall(callId, {
        endReason: 'provider_error',
        endedAt: ctx.runtime.now(),
        durationMs: 0,
        estimatedCostCny: 0,
        lastErrorCode: 'voice_session_failed'
      })
      throw new VoiceCallError('voice_session_failed')
    }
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
