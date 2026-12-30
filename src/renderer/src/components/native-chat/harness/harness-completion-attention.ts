import { parseWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { isFolderWorkspaceInstanceId } from '../../../../../shared/worktree/id'
import { isStructuredTab } from '../../../../../shared/agent-session/view/structured-agent-session-tab'
import { structuredChatTabBySessionId } from '@/lib/agent-session/tab-identity/structured-chat-tab-index'
import { useAppStore } from '@/store'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { dispatchStructuredTurnCompletionAttention } from '../session/attention/structured-attention-dispatch'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export function notifyHarnessCompletion(
  worktree: Worktree,
  sessionId: string,
  turnId: string,
  target: RuntimeClientTarget
) {
  const tab = structuredChatTabBySessionId(
    useAppStore.getState().unifiedTabsByWorktree,
    worktree.id,
    sessionId
  )
  const host = workflowHost(worktree)
  if (
    tab &&
    tab.agentSessionAgent === 'harness' &&
    isStructuredTab(tab) &&
    (tab.executionHostId ?? host) === host
  ) {
    dispatchStructuredTurnCompletionAttention(
      tab,
      {
        scope: {
          executionHostId: host,
          workspaceId: worktree.id,
          workspaceKind: isFolderWorkspaceInstanceId(worktree.id) ? 'folder' : 'git-worktree',
          wslDistro: parseWslUncPath(worktree.path)?.distro ?? null
        },
        sessionId,
        turnId,
        completedAt: Date.now(),
        outcome: 'success'
      },
      target
    )
  }
}
