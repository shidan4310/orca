import type { OrcaRuntimeService } from '../../orca-runtime'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import type { RpcEnvelopeMeta, RpcMethod, RpcRequest, RpcStreamingMethod } from '../core'
import { admitRpcRequest } from './rpc-request-admission-prologue'
import type { LazyRpcMethodLoader } from '../lazy-rpc-method-group'
import type { RpcDispatchStreamingOptions } from './dispatcher-stream-options'

export function admitDispatcherRequest<M extends RpcMethod | RpcStreamingMethod>(
  runtime: OrcaRuntimeService,
  lazyLoader: LazyRpcMethodLoader,
  pinnedCallerScope: RpcCallerScope | undefined,
  request: RpcRequest,
  options: RpcDispatchStreamingOptions | undefined,
  meta: RpcEnvelopeMeta,
  isTransportSupported: (method: RpcMethod | RpcStreamingMethod) => method is M
) {
  const loadPending = lazyLoader.ensureMethodLoaded(request.method)
  const runAdmit = () =>
    admitRpcRequest(
      { runtime, registry: lazyLoader.registry, meta, pinnedCallerScope },
      request,
      options,
      isTransportSupported
    )
  return loadPending ? loadPending.then(runAdmit) : runAdmit()
}
