import type {
  VoiceActionAuthorization,
  VoiceActionGate,
  VoiceActionGateRequest
} from '../../../voice/voice-action-gate'
import { getActiveRpcAgentSessionId } from '../callers/active-call'
import type { RpcRequest } from '../core'

export type DispatcherVoiceAction = {
  complete(error?: unknown): void
}

function sessionIdsOf(request: RpcRequest): string[] {
  const ids = new Set<string>()
  const active = getActiveRpcAgentSessionId()
  if (active) {
    ids.add(active)
  }
  const claimed = request.orchestrationCompatibilityEvidence?.agentSessionId
  if (claimed) {
    ids.add(claimed)
  }
  return Array.from(ids)
}

async function gateFor(
  option: VoiceActionGate | null | undefined,
  sessionIds: readonly string[]
): Promise<VoiceActionGate | null> {
  if (sessionIds.length === 0) {
    return null
  }
  if (option !== undefined) {
    return option
  }
  const slot = await import('../../../voice/voice-call-service-slot')
  return typeof slot.getVoiceActionGate === 'function' ? slot.getVoiceActionGate() : null
}

/** Holds a voice-originated RPC until its gate decision; non-voice calls pass straight through. */
export async function prepareDispatcherVoiceAction(
  request: RpcRequest,
  params: unknown,
  option: VoiceActionGate | null | undefined
): Promise<DispatcherVoiceAction | null> {
  const sessionIds = sessionIdsOf(request)
  const gate = await gateFor(option, sessionIds)
  if (!gate) {
    return null
  }
  const gateRequest: VoiceActionGateRequest = {
    method: request.method,
    params,
    sessionIds
  }
  const authorization: VoiceActionAuthorization | null = await gate.authorize(gateRequest)
  if (!authorization) {
    return null
  }
  return {
    complete: (error?: unknown) => gate.complete(authorization, error)
  }
}
