import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { isFloatingWorkspaceId } from '../../../../../shared/workspace/identity/floating-workspace-worktree'
import { openStructuredAgentSessionProvisionalTab } from './structured-agent-session-launch-surface'

export function canOpenHarnessChat(worktreeId: string): boolean {
  return !isWebClientLocation() && !isFloatingWorkspaceId(worktreeId)
}

export function openHarnessChat(worktreeId: string, targetGroupId?: string): void {
  const executionHostId = getKnownExecutionHostIdForWorktree(useAppStore.getState(), worktreeId)
  if (!executionHostId) {
    return
  }
  openStructuredAgentSessionProvisionalTab({
    worktreeId,
    executionHostId,
    targetGroupId,
    sessionId: createNonSecureContextUuid(),
    agent: 'harness'
  })
}
