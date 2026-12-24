import {
  defineMethod,
  defineStreamingMethod,
  InvalidArgumentError,
  type RpcContext
} from '../../core'
import {
  VoiceCallEnd,
  VoiceCallEventParams,
  VoiceCallGetActiveParams,
  VoiceCallResumeGrantParams,
  VoiceCallStart,
  VoiceCallsListForBot,
  VoiceCallSubscribeParams,
  VoiceMossKeySet,
  VoicePendingActionDecide,
  VoiceProviderPromptRespond,
  VoiceThreadGet
} from '../../../../../shared/rpc-contract/voice/voice-params'
import {
  assertMossApiKeyOpensHere,
  clearMossApiKeyCredential,
  getMossCredentialsStatus,
  saveMossApiKeyCredential
} from '../../../../voice/moss-credential-commands'
import { getVoiceCallService } from '../../../../voice/voice-call-service-slot'
import { VoiceCallError } from '../../../../voice/voice-call-error'
import { ownerOnly } from '../bots-caller-gates'
import { structuredCallerFor } from '../structured-sessions/creation/structured-agent-session-gate'
import { startRpcVoiceCall } from '../../../../voice/voice-call-start-request'
import type { VoiceCallServerEvent } from '../../../../../shared/realtime-voice/voice-call-types'

let voiceSubscriptionSeq = 0

function ownerVoiceCall(context: RpcContext): void {
  ownerOnly(context, 'Only your owner can use voice calls, in Orca.')
}

function voiceThreadTitle(now = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `Voice call · ${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`
}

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
  }),
  defineMethod({
    name: 'voice.call.start',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallStart,
    handler: async ({ botId }, context) => {
      ownerVoiceCall(context)
      context.runtime.bots.assertEnabled()
      const bot = context.runtime.bots.list().find((entry) => entry.id === botId)
      if (!bot) {
        throw new VoiceCallError('bot_not_found')
      }
      const settings = context.runtime.requireStore().getSettings()
      const service = getVoiceCallService()
      service.bindRuntime(context.runtime)
      return startRpcVoiceCall({
        service,
        runtime: context.runtime,
        bot,
        settings: settings.realtimeVoice,
        title: voiceThreadTitle(),
        ...(context.connectionId ? { connectionId: context.connectionId } : {}),
        ...(context.signal ? { signal: context.signal } : {})
      })
    }
  }),
  defineMethod({
    name: 'voice.thread.get',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceThreadGet,
    handler: async (params, context) => {
      ownerVoiceCall(context)
      context.runtime.bots.assertEnabled()
      const bot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new VoiceCallError('bot_not_found')
      }
      return getVoiceCallService().readThread(params.botId, params.sessionId)
    }
  }),
  defineMethod({
    name: 'voice.calls.listForBot',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallsListForBot,
    handler: async (params, context) => {
      ownerVoiceCall(context)
      context.runtime.bots.assertEnabled()
      const bot = context.runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new VoiceCallError('bot_not_found')
      }
      return getVoiceCallService().listCallSummaries(params.botId, params.limit)
    }
  }),
  defineMethod({
    name: 'voice.pending.decide',
    permission: 'workspace',
    share: 'not-shared',
    params: VoicePendingActionDecide,
    handler: async ({ actionId, decision }, context) => {
      if (
        context.caller?.kind !== 'desktop' ||
        context.plugin !== undefined ||
        context.orchestrationCaller !== undefined
      ) {
        throw new InvalidArgumentError(
          'Only an owner’s Orca desktop window can confirm a voice action.'
        )
      }
      const action = getVoiceCallService().decidePendingAction(actionId, decision)
      return { action }
    }
  }),
  defineMethod({
    name: 'voice.providerPrompt.respond',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceProviderPromptRespond,
    handler: async (params, context) => {
      ownerVoiceCall(context)
      if (
        context.caller?.kind !== 'desktop' ||
        context.plugin !== undefined ||
        context.orchestrationCaller !== undefined
      ) {
        throw new InvalidArgumentError(
          'Only an owner’s Orca desktop window can answer a voice prompt.'
        )
      }
      return getVoiceCallService().respondProviderPrompt({
        params,
        caller: structuredCallerFor(context)
      })
    }
  }),
  defineMethod({
    name: 'voice.call.event',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallEventParams,
    handler: async (params, context) => {
      ownerVoiceCall(context)
      const service = getVoiceCallService()
      service.bindRuntime(context.runtime)
      service.handleEvent({
        callId: params.callId,
        seq: params.seq,
        ...(params.at !== undefined ? { at: params.at } : {}),
        event: params.event
      })
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'voice.call.end',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallEnd,
    handler: async (params, context) => {
      ownerVoiceCall(context)
      return getVoiceCallService().endCall({
        callId: params.callId,
        ...(params.reason ? { reason: params.reason } : {})
      })
    }
  }),
  defineMethod({
    name: 'voice.call.resumeGrant',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallResumeGrantParams,
    handler: async (params, context) => {
      ownerVoiceCall(context)
      return getVoiceCallService().createResumeGrant({
        callId: params.callId,
        sessionId: params.sessionId,
        controlCredential: params.controlCredential
      })
    }
  }),
  defineMethod({
    name: 'voice.call.getActive',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallGetActiveParams,
    handler: async ({ botId }, context) => {
      ownerVoiceCall(context)
      const service = getVoiceCallService()
      const call = service.getActiveCall(botId)
      const providerPrompts = call ? (service.getProviderPrompts?.(call.callId) ?? []) : []
      return {
        call,
        providerPrompts,
        providerPrompt: providerPrompts[0] ?? null
      }
    }
  }),
  defineStreamingMethod({
    name: 'voice.call.subscribe',
    permission: 'workspace',
    share: 'not-shared',
    params: VoiceCallSubscribeParams,
    handler: async ({ callId }, ctx, emit) => {
      ownerVoiceCall(ctx)
      const service = getVoiceCallService()
      const call = service.getCall(callId)
      if (!call) {
        throw new VoiceCallError('voice_call_not_found')
      }
      if (ctx.signal?.aborted) {
        return
      }
      await new Promise<void>((resolve) => {
        let closed = false
        const unsubscribe = service.subscribe(callId, (event: VoiceCallServerEvent) => {
          if (!closed) {
            emit(event)
          }
        })
        const seq = ++voiceSubscriptionSeq
        const subscriptionId = `voice-call-${ctx.connectionId ?? 'inproc'}-${seq}`
        const cleanup = (): void => {
          if (closed) {
            return
          }
          closed = true
          unsubscribe()
          resolve()
        }
        ctx.runtime.registerSubscriptionCleanup(subscriptionId, cleanup, ctx.connectionId)
        ctx.signal?.addEventListener(
          'abort',
          () => ctx.runtime.cleanupSubscription(subscriptionId),
          {
            once: true
          }
        )
        if (ctx.signal?.aborted) {
          ctx.runtime.cleanupSubscription(subscriptionId)
          return
        }
        const providerPrompts = service.getProviderPrompts?.(callId) ?? []
        emit({
          type: 'ready',
          call,
          transcript: service.getTranscript(callId),
          pendingAction: service.getOpenPendingAction(callId),
          providerPrompts,
          providerPrompt: providerPrompts[0] ?? null
        })
      })
    }
  })
]
