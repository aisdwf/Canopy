import { projectGroupIdFromRepoId } from '../../../../../shared/folder-workspaces/folder-workspace-worktree'
import { ChevronDown, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { openTaskWorkflow, workflowHost } from '@/lib/workspace/task-workflow'
import { appStoreActions } from '@/store/actions'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent
} from '@/components/ui/dropdown-menu'
import { getWorkspaceStatus } from '../../../../../shared/workspace/status/workspace-statuses'
import { getWorkspaceStatusVisualMeta } from '../../sidebar/workspace-status/presentation/workspace-status'
import { useContextWorkspaceStatuses } from '../../sidebar/workspace-status/presentation/use-workspace-board-statuses'
import { translateWorkspaceBoardStatusLabel } from '../../sidebar/workspace-status/presentation/workspace-board-status-label'
import { cn } from '@/lib/class-names'

export function TaskStatusMenu({
  worktreeId,
  submenu = false
}: {
  worktreeId: string
  submenu?: boolean
}) {
  const t = useTranslate()
  const worktree = useWorktreeById(worktreeId)
  const { workspaceStatuses } = useContextWorkspaceStatuses(worktree ? [worktree] : [])
  if (!worktree || !worktree.repoId || projectGroupIdFromRepoId(worktree.repoId)) {
    return null
  }
  const current = getWorkspaceStatus(worktree, workspaceStatuses)
  const selected = workspaceStatuses.find((status) => status.id === current)
  if (!selected) {
    return null
  }
  const label = translateWorkspaceBoardStatusLabel(selected, t)
  const meta = getWorkspaceStatusVisualMeta(selected, t)
  async function assign(status: string) {
    if (!worktree || status === current) {
      return
    }
    const result = await appStoreActions.updateWorktreeMeta(
      worktreeId,
      { workspaceStatus: status },
      { executionHostId: workflowHost(worktree) }
    )
    if (!result.ok) {
      toast.error(result.error)
    }
  }
  const items = (
    <>
      <DropdownMenuRadioGroup value={current} onValueChange={(status) => void assign(status)}>
        {workspaceStatuses.map((status) => {
          const visual = getWorkspaceStatusVisualMeta(status, t)
          return (
            <DropdownMenuRadioItem key={status.id} value={status.id}>
              <visual.icon className={cn('size-3.5', visual.tone)} />
              {translateWorkspaceBoardStatusLabel(status, t)}
            </DropdownMenuRadioItem>
          )
        })}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => openTaskWorkflow(worktree)}>
        <Settings2 className="size-4" />
        任务工作流
      </DropdownMenuItem>
    </>
  )
  const icon = <meta.icon className={cn('size-3.5 shrink-0', meta.tone)} />
  if (submenu) {
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          {icon}
          {label}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>{items}</DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={`任务状态 · ${label}`}
          data-task-status-trigger=""
          className="h-pill w-28 shrink-0 gap-1 text-muted-foreground @min-[600px]/tab-strip:mr-5 @max-[370px]/tab-strip:w-7 @max-[370px]/tab-strip:px-1 @max-[260px]/tab-strip:hidden"
        >
          {icon}
          <span className="min-w-0 truncate @max-[370px]/tab-strip:hidden">{label}</span>
          <ChevronDown className="size-3 @max-[370px]/tab-strip:hidden" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {items}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
