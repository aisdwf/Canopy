import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isBotPage } from '@/components/bots/bot-workspace'
import { readBotGroups } from '@/lib/bot-group-catalog-snapshot'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAppStore } from '@/store'
import { botOfHomeWorkspace } from '../../../../../shared/bots/bot-homes'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { physicalWorkspaceOf } from '../../../../../shared/workspace/identity/person-workspace-key'
import { isFloatingWorkspaceId } from '../../../../../shared/workspace/identity/floating-workspace-worktree'
import { openStructuredAgentSessionProvisionalTab } from './structured-agent-session-launch-surface'

export function canOpenHarnessChat(worktreeId: string): boolean {
  return !isWebClientLocation() && !isFloatingWorkspaceId(worktreeId)
}

export function canOpenDefaultHarnessChat(worktreeId: string): boolean {
  return (
    canOpenHarnessChat(worktreeId) &&
    !isBotPage(worktreeId) &&
    botOfHomeWorkspace(readBotGroups(), physicalWorkspaceOf(worktreeId)) === null
  )
}

export function openHarnessChat(worktreeId: string, targetGroupId?: string): string | null {
  const executionHostId = getKnownExecutionHostIdForWorktree(useAppStore.getState(), worktreeId)
  if (!executionHostId) {
    return null
  }
  const tab = openStructuredAgentSessionProvisionalTab({
    worktreeId,
    executionHostId,
    targetGroupId,
    sessionId: createNonSecureContextUuid(),
    agent: 'harness'
  })
  return tab?.id ?? null
}
