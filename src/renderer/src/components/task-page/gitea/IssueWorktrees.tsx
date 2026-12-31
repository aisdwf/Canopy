import { runWithFinally } from '@/lib/run-with-finally'
import { useMemo, useState } from 'react'
import { GitBranch, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { activateAndRevealWorktreeWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { getWorktreeAttachmentLabel } from '@/lib/workspace/display/worktree-attachment-label'
import { getRepoWorkspaceCreationTargetHint } from '@/lib/workspace/creation/project-host-workspace-target'
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { attachWorkflowIssues, workflowHost } from '@/lib/workspace/task-workflow'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { isSameCloneRemote } from '../../../../../shared/git/remotes/git-remote-identity'
import type { GiteaIssue } from '../../../../../shared/source-control/gitea-board'
import {
  isWorkflowIssue,
  issueAttachment
} from '../../../../../shared/source-control/gitea-workflow'
import { isWorktreeRetiredByRemoval } from '../../../../../shared/worktree/removal/removal-visibility'
import type { Worktree } from '../../../../../shared/worktree/types'

export function useIssueWorktrees() {
  const worktrees = useAppStoreKey('worktreesByRepo', getIndexedAllWorktrees)
  const repos = useAppStoreKey('repos')
  const setups = useAppStoreKey('projectHostSetups')
  const byUrl = useMemo(() => {
    const index = new Map<string, Worktree[]>()
    for (const worktree of worktrees) {
      if (isWorktreeRetiredByRemoval(worktree)) {
        continue
      }
      for (const item of worktree.linkedItems ?? []) {
        if (isWorkflowIssue(item) && item.url) {
          const key = item.url.toLowerCase()
          const linked = index.get(key) ?? []
          linked.push(worktree)
          index.set(key, linked)
        }
      }
    }
    return index
  }, [worktrees])

  function create(issue: GiteaIssue) {
    const url = issue.url.slice(0, issue.url.lastIndexOf('/issues/'))
    const matches = repos.filter(
      (repo) => repo.gitRemoteIdentity && isSameCloneRemote(repo.gitRemoteIdentity.remoteUrl, url)
    )
    const repo = matches.length === 1 ? matches[0] : undefined
    appStoreActions.openModal('new-workspace-composer', {
      initialRepoId: repo?.id,
      initialWorkspaceTarget: repo ? getRepoWorkspaceCreationTargetHint(repo, setups) : undefined,
      initialGiteaIssue: issueAttachment(issue)
    })
  }
  return { byUrl, create, worktrees, repos }
}

export function IssueWorktrees({
  issue,
  links
}: {
  issue: GiteaIssue
  links: ReturnType<typeof useIssueWorktrees>
}) {
  const t = useTranslate()
  const attached = links.byUrl.get(issue.url.toLowerCase())
  if (!attached) {
    return (
      <Button
        variant="ghost"
        size="xs"
        className="text-muted-foreground"
        onClick={() => links.create(issue)}
      >
        <Plus className="size-3.5" />
        {t('auto.components.NewWorkspaceComposerModal.createWorktree', 'Create worktree')}
      </Button>
    )
  }
  return attached.map((worktree) => {
    const host = workflowHost(worktree)
    return (
      <Button
        key={JSON.stringify([host, worktree.id])}
        variant="ghost"
        size="xs"
        className="max-w-full"
        onClick={() => {
          const result = activateAndRevealWorktreeWithOutcome(worktree.id, {
            navigationIntent: 'user-open',
            executionHostId: host
          })
          if ('refused' in result && !result.refused.failureNotified) {
            toast.error(
              t(
                'auto.components.TaskPage.585dba2989',
                'Unable to open the workspace attached to this issue.'
              )
            )
          }
        }}
      >
        <GitBranch className="size-3.5" />
        <span className="truncate">
          {getWorktreeAttachmentLabel(worktree)}
          {attached.length > 1 ? ` · ${host}` : ''}
        </span>
      </Button>
    )
  })
}

export function BindExistingWorktree({
  issue,
  links
}: {
  issue: GiteaIssue
  links: ReturnType<typeof useIssueWorktrees>
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const attached = links.byUrl.get(issue.url.toLowerCase()) ?? []
  async function bind(worktree: Worktree) {
    if (busy) {
      return
    }
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await attachWorkflowIssues(worktree, [issueAttachment(issue)])
          setOpen(false)
        } catch (error) {
          toast.error(String(error))
        }
      },
      () => {
        setBusy(false)
      }
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs" variant="outline" disabled={busy}>
          关联已有工作树
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-0" align="start">
        <Command>
          <CommandInput placeholder="搜索仓库、工作树或分支" />
          <CommandList>
            <CommandEmpty>没有可关联的工作树</CommandEmpty>
            {open &&
              links.worktrees.map((row) => {
                if (
                  row.isArchived ||
                  row.unverified ||
                  !row.branch ||
                  isWorktreeRetiredByRemoval(row) ||
                  attached.includes(row)
                ) {
                  return null
                }
                const host = workflowHost(row)
                const repo = links.repos.find(
                  (item) => item.id === row.repoId && getRepoExecutionHostId(item) === host
                )
                if (!repo || repo.kind === 'folder') {
                  return null
                }
                const id = JSON.stringify([host, row.id])
                const label = getWorktreeAttachmentLabel(row)
                return (
                  <CommandItem
                    key={id}
                    value={id}
                    keywords={[repo.displayName, label, row.branch]}
                    disabled={busy}
                    onSelect={() => void bind(row)}
                  >
                    <div className="min-w-0">
                      <div className="truncate">
                        {repo.displayName} · {label}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {host} · {row.branch}
                      </div>
                    </div>
                  </CommandItem>
                )
              })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
