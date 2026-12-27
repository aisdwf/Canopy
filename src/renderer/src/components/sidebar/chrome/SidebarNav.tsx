import React from 'react'
import { BookOpen, CalendarClock, Ellipsis, Search } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { cn } from '@/lib/class-names'
import { useShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { HideSidebarMenu, SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME } from './sidebar-nav-controls'
import { WorktreeJumpPalette } from '@/components/worktree-jump/worktree-jump-palette-preload'
import { useTranslate } from '@/i18n/use-translate'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { selectAppRailVisible } from '../../app-rail/app-rail-layout'
import { useCurrentWindowProjectClaim } from '@/lib/workspace/ownership/window-ownership-client'
import { findProjectWindowRepo } from '@/lib/workspace/creation/project-window-create-target'
import { appStoreActions } from '@/store/actions'

export function shouldShowMobileButton(
  settings: Partial<Pick<GlobalSettings, 'showMobileButton'>> | null | undefined
): boolean {
  // Default-off: existing profiles without a choice were migrated to an explicit true on load.
  return settings?.showMobileButton === true
}

export function shouldShowAutomationsButton(
  settings: Partial<Pick<GlobalSettings, 'showAutomationsButton'>> | null | undefined
): boolean {
  return settings?.showAutomationsButton === true
}

export function shouldShowArtifactsButton(
  _settings: Partial<Pick<GlobalSettings, 'showArtifactsButton'>> | null | undefined
): boolean {
  return false
}

export function shouldShowSkillsButton(
  settings:
    | Partial<Pick<GlobalSettings, 'showSkillsButton' | 'skillsPageAvailable'>>
    | null
    | undefined
): boolean {
  return settings?.skillsPageAvailable === true && settings.showSkillsButton === true
}

const LazySidebarTaskNavButton = lazyWithRetry(
  () =>
    import('./SidebarTaskNavButton').then((module) => ({
      default: module.SidebarTaskNavButton
    })),
  { reloadKey: 'sidebar-task-nav-button' }
)

const SidebarNav = React.memo(function SidebarNav({
  projectScoped = false
}: {
  projectScoped?: boolean
}) {
  const t = useTranslate()
  const botsEnabled = useBotsEnabled()
  const projectClaim = useCurrentWindowProjectClaim()
  const repos = useAppStoreKey('repos')
  const projectName = React.useMemo(() => {
    if (!projectScoped || !projectClaim) {
      return null
    }
    return findProjectWindowRepo(repos, projectClaim)?.displayName ?? projectClaim.repoId
  }, [projectClaim, projectScoped, repos])
  const worktreePaletteShortcutCombos = useShortcutKeyComboDetails('worktree.palette')
  const openAutomationsPage = appStoreActions.openAutomationsPage
  const openSkillsPage = appStoreActions.openSkillsPage
  const openModal = appStoreActions.openModal
  const updateSettings = appStoreActions.updateSettings
  const activeView = useAppStoreKey('activeView')
  const showAutomationsButton = useAppStoreKey('settings', (settings) =>
    shouldShowAutomationsButton(settings)
  )
  const showSkillsButton = useAppStoreKey('settings', (settings) =>
    shouldShowSkillsButton(settings)
  )
  const automationsActive = activeView === 'automations'
  const appRailVisible = useAppStore(selectAppRailVisible)
  const skillsActive = activeView === 'skills'
  const hideAutomationsButton = React.useCallback(() => {
    void updateSettings({ showAutomationsButton: false })
  }, [updateSettings])
  const hideSkillsButton = React.useCallback(() => {
    void updateSettings({ showSkillsButton: false })
  }, [updateSettings])

  return (
    <div
      className="flex flex-col gap-0.5 px-2 pt-2 pb-1"
      data-contextual-tour-target="sidebar-navigation"
    >
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          onClick={() => openModal('worktree-palette')}
          onPointerEnter={WorktreeJumpPalette.preload}
          onFocus={WorktreeJumpPalette.preload}
          aria-label={
            projectName
              ? t('sidebar.projectWindow.searchProject', 'Search {{project}}', {
                  project: projectName
                })
              : botsEnabled
                ? t('bots.palette.sidebarSearchLabel', 'Search bots, workspaces, and browser tabs')
                : t(
                    'auto.components.sidebar.SidebarNav.0c3395fd32',
                    'Search worktrees and browser tabs'
                  )
          }
          className="group flex min-w-0 flex-1 items-center gap-2 rounded-md bg-worktree-sidebar-foreground/5 px-2 py-1.5 text-left text-[13px] font-medium tracking-tight text-worktree-sidebar-foreground/60 transition-colors hover:bg-worktree-sidebar-foreground/8"
        >
          <Search
            className={`size-4 shrink-0 ${SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME}`}
            strokeWidth={1.75}
          />
          <span className="min-w-0 flex-1 truncate">
            {projectName
              ? t('sidebar.projectWindow.searchProject', 'Search {{project}}', {
                  project: projectName
                })
              : t('auto.components.sidebar.SidebarNav.80611a8b10', 'Search')}
          </span>
          <span className="pointer-events-none hidden shrink-0 items-center gap-1 group-hover:flex group-focus-visible:flex">
            {worktreePaletteShortcutCombos.map((combo) => (
              <ShortcutKeyCombo
                key={combo.keys.join('-')}
                keys={combo.keys}
                doubleTap={combo.doubleTap}
                className="inline-flex gap-0.5"
                keyCapClassName="min-w-4 border-worktree-sidebar-border/80 bg-worktree-sidebar-foreground/8 px-1 py-px text-[9px] text-worktree-sidebar-foreground/55 shadow-none"
                separatorClassName="text-[9px] text-worktree-sidebar-foreground/45"
              />
            ))}
          </span>
        </button>
        {!projectScoped && !appRailVisible && !showAutomationsButton ? (
          <SidebarMoreMenu automationsActive={automationsActive} />
        ) : null}
      </div>
      {projectScoped ? null : (
        <>
          {appRailVisible ? null : (
            <React.Suspense fallback={null}>
              <LazySidebarTaskNavButton />
            </React.Suspense>
          )}
          {showSkillsButton && !appRailVisible ? (
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  data-workspace-board-dismiss=""
                  onClick={openSkillsPage}
                  aria-current={skillsActive ? 'page' : undefined}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors',
                    skillsActive
                      ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
                      : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
                  )}
                >
                  <BookOpen
                    className={cn(
                      'size-4 shrink-0',
                      !skillsActive && SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME
                    )}
                    strokeWidth={skillsActive ? 2.25 : 1.75}
                  />
                  <span className="flex-1">
                    {t('auto.components.sidebar.SidebarNav.skills', 'Skills')}
                  </span>
                </button>
              </ContextMenuTrigger>
              <HideSidebarMenu onHide={hideSkillsButton} />
            </ContextMenu>
          ) : null}
          {showAutomationsButton && !appRailVisible ? (
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  data-workspace-board-dismiss=""
                  onClick={openAutomationsPage}
                  aria-current={automationsActive ? 'page' : undefined}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors',
                    automationsActive
                      ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
                      : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
                  )}
                >
                  <CalendarClock
                    className={cn(
                      'size-4 shrink-0',
                      !automationsActive && SIDEBAR_NAV_DIMMED_ICON_CLASS_NAME
                    )}
                    strokeWidth={automationsActive ? 2.25 : 1.75}
                  />
                  <span className="flex-1">
                    {t('auto.components.sidebar.SidebarNav.f323383e9a', 'Automations')}
                  </span>
                </button>
              </ContextMenuTrigger>
              <HideSidebarMenu onHide={hideAutomationsButton} />
            </ContextMenu>
          ) : null}
        </>
      )}
    </div>
  )
})

function SidebarMoreMenu({ automationsActive }: { automationsActive: boolean }) {
  const t = useTranslate()
  const label = t('appRail.more', 'More')
  const openingAutomations = React.useRef(false)
  return (
    <DropdownMenu modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={label}
              className={automationsActive ? 'bg-worktree-sidebar-accent' : 'text-muted-foreground'}
            >
              <Ellipsis className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (openingAutomations.current) {
            event.preventDefault()
            openingAutomations.current = false
          }
        }}
      >
        <DropdownMenuItem
          aria-current={automationsActive ? 'page' : undefined}
          onSelect={() => {
            openingAutomations.current = true
            appStoreActions.openAutomationsPage()
          }}
        >
          <CalendarClock className="size-3.5" />
          {t('auto.components.sidebar.SidebarNav.f323383e9a', 'Automations')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export default SidebarNav
