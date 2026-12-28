import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, MessageSquare, Pencil, Play, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { openStructuredAgentSessionProvisionalTab } from '@/lib/agent-session/launch/structured-agent-session-launch-surface'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { deriveAiVaultWorkspaceScopePaths } from '../../../../../../shared/ai-vault/scanning/ai-vault-scope-paths'
import { AGENT_NAME } from '../../../../../../shared/app-lifecycle/identity/app-identity'
import {
  ALL_EXECUTION_HOSTS_SCOPE,
  parseExecutionHostId,
  type ExecutionHostId,
  type ExecutionHostScope
} from '../../../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import type { AiVaultScope } from '../../../../../../shared/ai-vault/contracts/ai-vault-types'
import {
  HARNESS_SESSIONS_CHANGED_EVENT,
  normalizeHarnessSessionTitle,
  type HarnessSessionSummary
} from '../../../../../../shared/harness-history'
import { syncOpenHarnessTabTitles } from '@/components/native-chat/harness/harness-session-persistence'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { parseWorkspaceKey } from '../../../../../../shared/workspace/identity/workspace-scope'
import { SessionTime } from '../session-list/ai-vault-session-time'

function matchesScope(
  session: HarnessSessionSummary,
  scope: AiVaultScope,
  activeWorktreePaths: readonly string[],
  scopePaths: readonly string[]
): boolean {
  if (scope === 'all') {
    return true
  }
  const paths = scope === 'workspace' ? activeWorktreePaths : scopePaths
  if (paths.length === 0) {
    return false
  }
  const target = normalizeRuntimePathForComparison(session.workspace)
  return paths.some((value) => normalizeRuntimePathForComparison(value) === target)
}

function matchesQuery(session: HarnessSessionSummary, rawQuery: string): boolean {
  const needle = rawQuery.trim().toLowerCase()
  if (!needle) {
    return true
  }
  if (session.title.toLowerCase().includes(needle)) {
    return true
  }
  if (session.branch?.toLowerCase().includes(needle)) {
    return true
  }
  if (session.modelName?.toLowerCase().includes(needle)) {
    return true
  }
  return session.previewMessages.some((message) => message.text.toLowerCase().includes(needle))
}

function resolveTargetWorkspace(
  session: HarnessSessionSummary,
  activeWorktreeId: string | null,
  worktrees: readonly Worktree[],
  folderWorkspaceIds: ReadonlySet<string>
): { worktreeId: string; executionHostId: ExecutionHostId } | null {
  const state = useAppStore.getState()
  const key = parseWorkspaceKey(session.worktreeId)
  const recordedExists =
    key?.type === 'folder'
      ? folderWorkspaceIds.has(key.folderWorkspaceId)
      : worktrees.some((item) => item.id === session.worktreeId)
  const worktreeId = recordedExists ? session.worktreeId : activeWorktreeId
  if (!worktreeId) {
    return null
  }
  const parsed = parseExecutionHostId(session.executionHostId)?.id
  const executionHostId =
    (recordedExists && parsed) || getKnownExecutionHostIdForWorktree(state, worktreeId) || 'local'
  return { worktreeId, executionHostId }
}

function closeOpenHarnessTabs(sessionId: string): void {
  const state = useAppStore.getState()
  for (const tabs of Object.values(state.unifiedTabsByWorktree)) {
    for (const tab of tabs) {
      if (tab.agentSessionAgent === 'harness' && tab.entityId === sessionId) {
        state.closeUnifiedTab(tab.id)
      }
    }
  }
}

export function FinchSessionHistorySection({
  scope,
  executionHostScope,
  query,
  activeWorktreeId,
  scopePaths
}: {
  scope: AiVaultScope
  executionHostScope: ExecutionHostScope
  query: string
  activeWorktreeId: string | null
  scopePaths: readonly string[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const allWorktrees = useAllWorktrees()
  const activeWorktree = useMemo(
    () => allWorktrees.find((item) => item.id === activeWorktreeId) ?? null,
    [allWorktrees, activeWorktreeId]
  )
  const activeWorktreePaths = useMemo(
    () => deriveAiVaultWorkspaceScopePaths(activeWorktree, allWorktrees),
    [activeWorktree, allWorktrees]
  )
  const folderWorkspaces = useAppStoreKey('folderWorkspaces')
  const folderWorkspaceIds = useMemo(
    () => new Set(folderWorkspaces.map((item) => item.id)),
    [folderWorkspaces]
  )
  const [sessions, setSessions] = useState<HarnessSessionSummary[]>([])
  const [collapsed, setCollapsed] = useState(false)

  const reload = useCallback(async () => {
    const api = window.api.harness
    if (!api?.listSessions) {
      return
    }
    try {
      const next = await api.listSessions()
      setSessions(next)
    } catch (error) {
      console.warn('[harness] failed to list sessions', error)
    }
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  useEffect(() => {
    const onChanged = () => void reload()
    window.addEventListener(HARNESS_SESSIONS_CHANGED_EVENT, onChanged)
    window.addEventListener('focus', onChanged)
    return () => {
      window.removeEventListener(HARNESS_SESSIONS_CHANGED_EVENT, onChanged)
      window.removeEventListener('focus', onChanged)
    }
  }, [reload])

  const filtered = useMemo(
    () =>
      sessions.filter(
        (session) =>
          (executionHostScope === ALL_EXECUTION_HOSTS_SCOPE ||
            session.executionHostId === executionHostScope) &&
          matchesScope(session, scope, activeWorktreePaths, scopePaths) &&
          matchesQuery(session, query)
      ),
    [sessions, executionHostScope, scope, activeWorktreePaths, scopePaths, query]
  )

  if (filtered.length === 0) {
    return null
  }

  const openSession = (session: HarnessSessionSummary): void => {
    const target = resolveTargetWorkspace(
      session,
      activeWorktreeId,
      allWorktrees,
      folderWorkspaceIds
    )
    if (!target) {
      toast.error(
        t(
          'auto.components.right.sidebar.AiVaultPanel.openWorkspaceBeforeResuming',
          'Open a workspace before resuming a session.'
        )
      )
      return
    }
    if (useAppStore.getState().activeWorktreeId !== target.worktreeId) {
      activateAndRevealWorkspace(target.worktreeId, { executionHostId: target.executionHostId })
    }
    openStructuredAgentSessionProvisionalTab({
      worktreeId: target.worktreeId,
      executionHostId: target.executionHostId,
      sessionId: session.sessionId,
      agent: 'harness'
    })
  }

  const startRename = (session: HarnessSessionSummary): void => {
    setEditingSessionId(session.sessionId)
    setEditingTitle(session.title)
  }

  const commitRename = async (session: HarnessSessionSummary): Promise<void> => {
    const next = normalizeHarnessSessionTitle(editingTitle)
    setEditingSessionId(null)
    if (!next || next === session.title) {
      return
    }
    const api = window.api.harness
    if (!api?.renameSession) {
      return
    }
    try {
      await api.renameSession(session.sessionId, next, 'user')
      syncOpenHarnessTabTitles(session.sessionId, next)
      window.dispatchEvent(new Event(HARNESS_SESSIONS_CHANGED_EVENT))
    } catch {
      toast.error(t('myHarness.renameFailed', "Couldn't rename the session"))
    }
  }

  const deleteSession = async (session: HarnessSessionSummary): Promise<void> => {
    const api = window.api.harness
    if (!api?.deleteSession) {
      return
    }
    const confirmed = await confirm({
      title: t('common.delete', 'Delete'),
      description: t(
        'auto.components.right.sidebar.AiVaultSessionDeleteDialog.description',
        '"{{value0}}" will be deleted. Once deleted, it will no longer be resumable from {{value1}}\'s own command line either.',
        { value0: session.title, value1: AGENT_NAME }
      ),
      confirmLabel: t('auto.components.right.sidebar.AiVaultSessionDeleteDialog.confirm', 'Delete'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return
    }
    try {
      await api.deleteSession(session.sessionId)
      closeOpenHarnessTabs(session.sessionId)
      window.dispatchEvent(new Event(HARNESS_SESSIONS_CHANGED_EVENT))
      toast.success(
        t('auto.components.right.sidebar.AiVaultPanel.sessionDeleted', 'Session deleted')
      )
    } catch {
      toast.error(
        t(
          'auto.components.right.sidebar.AiVaultPanel.sessionDeleteFailed',
          "Couldn't delete the session"
        )
      )
    }
  }

  return (
    <div className="shrink-0 border-b border-sidebar-border">
      <button
        type="button"
        className="flex h-8 w-full items-center gap-2 border-b border-sidebar-border bg-sidebar-accent/60 px-3 text-left text-xs font-semibold text-foreground transition-colors hover:bg-sidebar-accent"
        onClick={() => setCollapsed((value) => !value)}
        aria-expanded={!collapsed}
      >
        <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{AGENT_NAME}</span>
        <span className="rounded-md border border-sidebar-border bg-background px-2 py-0.5 text-[11px] font-semibold tabular-nums leading-none text-foreground shadow-xs">
          {filtered.length}
        </span>
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-foreground/80 transition-transform',
            !collapsed && 'rotate-90'
          )}
        />
      </button>
      {!collapsed && (
        <div className="max-h-60 overflow-y-auto">
          {filtered.map((session) => {
            const latest = session.previewMessages.at(-1)
            return (
              <div
                key={session.sessionId}
                role="button"
                tabIndex={0}
                onClick={() => openSession(session)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    openSession(session)
                  }
                }}
                className="group/session-row flex w-full min-w-0 cursor-pointer flex-col border-b border-sidebar-border px-3 py-2 text-left transition-colors last:border-b-0 hover:bg-sidebar-accent/55 focus-visible:bg-sidebar-accent/55 focus-visible:outline-none"
              >
                <div className="flex min-w-0 items-center gap-1">
                  {editingSessionId === session.sessionId ? (
                    <input
                      type="text"
                      autoFocus
                      value={editingTitle}
                      onChange={(event) => setEditingTitle(event.target.value)}
                      onClick={(event) => event.stopPropagation()}
                      onKeyDown={(event) => {
                        event.stopPropagation()
                        if (event.key === 'Enter') {
                          event.preventDefault()
                          void commitRename(session)
                        } else if (event.key === 'Escape') {
                          event.preventDefault()
                          setEditingSessionId(null)
                        }
                      }}
                      onBlur={() => void commitRename(session)}
                      aria-label={t('common.rename', 'Rename')}
                      className="h-5 min-w-0 flex-1 rounded border border-input bg-background px-1.5 text-[13px] font-medium leading-5 text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-5 text-foreground">
                      {session.title}
                    </span>
                  )}
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/session-row:opacity-100 group-focus-within/session-row:opacity-100">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="size-6"
                          aria-label={t('common.rename', 'Rename')}
                          onClick={(event) => {
                            event.stopPropagation()
                            startRename(session)
                          }}
                        >
                          <Pencil className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t('common.rename', 'Rename')}
                      </TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="size-6"
                          aria-label={t(
                            'auto.components.right.sidebar.AiVaultSessionRow.resumeInNewTab',
                            'Resume in New Tab'
                          )}
                          onClick={(event) => {
                            event.stopPropagation()
                            openSession(session)
                          }}
                        >
                          <Play className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t(
                          'auto.components.right.sidebar.AiVaultSessionRow.resumeInNewTab',
                          'Resume in New Tab'
                        )}
                      </TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="size-6 text-muted-foreground hover:text-destructive"
                          aria-label={t(
                            'auto.components.right.sidebar.AiVaultSessionRow.delete',
                            'Delete'
                          )}
                          onClick={(event) => {
                            event.stopPropagation()
                            void deleteSession(session)
                          }}
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t('auto.components.right.sidebar.AiVaultSessionRow.delete', 'Delete')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                {latest && (
                  <div className="mt-0.5 line-clamp-2 min-w-0 text-[12px] leading-4 text-muted-foreground">
                    {latest.text}
                  </div>
                )}
                <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="shrink-0 font-medium text-foreground/80">{AGENT_NAME}</span>
                  {session.modelName && (
                    <span className="min-w-0 truncate">· {session.modelName}</span>
                  )}
                  {scope !== 'workspace' && session.branch && (
                    <span className="min-w-0 truncate">· {session.branch}</span>
                  )}
                  <span className="ml-auto shrink-0">
                    <SessionTime value={session.updatedAt} />
                  </span>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
