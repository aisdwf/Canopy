import React from 'react'
import { History, List } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { cn } from '@/lib/class-names'
import { SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME, HideSidebarMenu } from './sidebar-nav-controls'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'

export function SidebarTaskNavButton(): React.JSX.Element {
  const svn = useAppStoreKey('taskPageData', (data) => data.svnBoard)
  const active = useAppStoreKey('activeView') === 'tasks'
  return (
    <>
      <BoardButton svn={false} active={active && !svn} />
      <BoardButton svn active={active && !!svn} />
    </>
  )
}

function BoardButton({ svn, active }: { svn: boolean; active: boolean }) {
  const t = useTranslate()
  const openTaskPage = appStoreActions.openTaskPage
  const updateSettings = appStoreActions.updateSettings
  const Icon = svn ? History : List
  const showTasksButton = useAppStoreKey(
    'settings',
    (settings) => (svn ? settings?.showSvnButton : settings?.showTasksButton) !== false
  )
  const hideTasksButton = React.useCallback(() => {
    void updateSettings(svn ? { showSvnButton: false } : { showTasksButton: false })
  }, [svn, updateSettings])

  if (!showTasksButton) {
    return null
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group relative">
          <button
            type="button"
            data-workspace-board-dismiss=""
            onClick={() => openTaskPage(svn ? { svnBoard: true } : {})}
            aria-current={active ? 'page' : undefined}
            data-contextual-tour-target={svn ? undefined : 'sidebar-tasks'}
            className={cn(
              'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors',
              active
                ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
                : 'text-worktree-sidebar-foreground/60 group-hover:bg-worktree-sidebar-foreground/8'
            )}
          >
            <Icon
              className={cn('size-4 shrink-0', !active && SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME)}
              strokeWidth={active ? 2.25 : 1.75}
            />
            <span className="flex-1">
              {svn
                ? t('svn.board', 'SVN board')
                : t('auto.components.sidebar.SidebarNav.fee535205b', 'Tasks')}
            </span>
          </button>
        </div>
      </ContextMenuTrigger>
      <HideSidebarMenu onHide={hideTasksButton} />
    </ContextMenu>
  )
}
