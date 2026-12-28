import { useEffect, useState } from 'react'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '@/runtime/rpc/targets/runtime-worktree-selector'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { captureRuntimeTargetPairing } from '@/runtime/rpc/environment-revisions/runtime-target-pairing'
import { useFileListOperationOwner } from '../file-explorer/navigation/file-explorer-operation-owner'

export type SvnWorkspace = { workspaceId: string; directory: string; environmentId: string | null }

export function useSvnWorkspace(workspaceId: string | null) {
  const directory = workspaceFileRoot(useFileListWorktree(workspaceId))
  const owner = useFileListOperationOwner(workspaceId)
  const environmentId =
    owner.kind === 'local'
      ? null
      : owner.kind === 'runtime' && !owner.readOnly && !owner.executionHostId.startsWith('ssh:')
        ? owner.environmentId
        : undefined
  const [found, setFound] = useState<SvnWorkspace>()
  useEffect(() => {
    if (!workspaceId || !directory || environmentId === undefined) {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const { target } = captureRuntimeTargetPairing(runtimeTargetForOwnerEnvironment(environmentId))
    void callRuntimeRpc<boolean>(
      target,
      'svn.run',
      {
        worktree: toRuntimeWorktreeSelector(workspaceId),
        expectedPath: directory,
        operation: { action: 'detect' }
      },
      { signal, timeoutMs: 15000, abortableLocal: true }
    )
      .then((detected) => {
        if (!signal.aborted) {
          setFound(detected === true ? { workspaceId, directory, environmentId } : undefined)
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          setFound(undefined)
        }
      })
    return () => controller.abort()
  }, [directory, workspaceId, environmentId])
  return found &&
    found.workspaceId === workspaceId &&
    found.directory === directory &&
    found.environmentId === environmentId
    ? found
    : undefined
}
