import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  SvnOperation,
  SvnResult
} from '../../../../shared/rpc-contract/source-control/svn-params'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../rpc/targets/runtime-worktree-selector'

export function callSvn(
  target: RuntimeClientTarget,
  workspaceId: string,
  expectedPath: string,
  operation: SvnOperation,
  confirmed?: true,
  signal?: AbortSignal
) {
  return callRuntimeRpc<SvnResult>(
    target,
    'svn.run',
    {
      worktree: toRuntimeWorktreeSelector(workspaceId),
      expectedPath,
      operation,
      confirmed
    },
    { timeoutMs: 135000, signal, abortableLocal: true }
  )
}
