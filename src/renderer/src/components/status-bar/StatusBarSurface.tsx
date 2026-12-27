import { useAppStoreFields } from '@/store/use-app-store-keys'
import React, { useState } from 'react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { shouldOpenStatusBarContextMenu } from './composition/status-bar-context-menu-policy'
import { CaffeinateStatusSegment } from './CaffeinateStatusSegment'
import { PluginStatusBarItems } from './plugins/PluginStatusBarItems'
import { StatusBarAttentionPill } from './attention/StatusBarAttentionPill'
import { WorkspaceCleanupStatusChip } from '../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { useStatusBarController } from './composition/use-status-bar-controller'
import { attachSidewaysWheel } from '../tab-bar/strip/tab-strip-scroll-metrics'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { GitBlameStatusSegment } from './GitBlameStatusSegment'

const ResourceUsageStatusSegment = lazyWithPreload(() =>
  import('./resources/ResourceUsageStatusSegment').then((module) => ({
    default: module.ResourceUsageStatusSegment
  }))
)
// The right-click menu loads on first hover or focus of the bar, before the click that opens it.
const StatusBarVisibilityMenu = lazyWithPreload(() =>
  import('./composition/StatusBarVisibilityMenu').then((module) => ({
    default: module.StatusBarVisibilityMenu
  }))
)
const preloadVisibilityMenu = (): void => StatusBarVisibilityMenu.preload()
const PortsStatusSegment = lazyWithPreload(() =>
  import('./host-connections/PortsStatusSegment').then((module) => ({
    default: module.PortsStatusSegment
  }))
)
const SshStatusSegment = lazyWithPreload(() =>
  import('./host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

function RemoteHostStatus(): React.JSX.Element | null {
  const hasHosts = useAppStoreFields(
    ['sshTargetLabels', 'runtimeEnvironments'],
    ({ sshTargetLabels, runtimeEnvironments }) =>
      sshTargetLabels.size > 0 || runtimeEnvironments.length > 0
  )
  return hasHosts ? <SshStatusSegment.WithFallback fallback={null} /> : null
}

export function StatusBarSurface(): React.JSX.Element | null {
  const controller = useStatusBarController()
  // Mounted from the first open on, so the menu keeps its close animation and focus return.
  const [menuMounted, setMenuMounted] = useState(false)
  if (!controller) {
    return null
  }
  if (controller.menuOpen && !menuMounted) {
    setMenuMounted(true)
  }
  const { setMenuOpen, setMenuPoint, showGitBlame, showPorts, showResourceUsage, showSsh } =
    controller
  return (
    <div
      data-orca-status-bar=""
      // Why: one line at any width. overflow-clip (not hidden) so focus can't scroll the bar; the clip margin spares focus rings and badge dots.
      // bg-shell-frame: the bar continues the shell frame below the pane card, with or without the rail (AppWorkspaceShell).
      className="flex items-center h-6 min-h-[24px] px-3.5 gap-4 overflow-clip [overflow-clip-margin:3px] whitespace-nowrap bg-shell-frame text-xs select-none shrink-0 relative"
      onPointerEnter={preloadVisibilityMenu}
      onFocusCapture={preloadVisibilityMenu}
      onContextMenuCapture={(event) => {
        if (!shouldOpenStatusBarContextMenu(event.target)) {
          return
        }
        // Close peer menus and anchor at the cursor so repeated right-clicks reposition the menu.
        event.preventDefault()
        window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
        const bounds = event.currentTarget.getBoundingClientRect()
        setMenuPoint({ x: event.clientX - bounds.left, y: event.clientY - bounds.top })
        setMenuOpen(true)
      }}
    >
      {!isPairedWebClientWindow() ? <PluginStatusBarItems alignment="left" /> : null}

      <div className="flex-1" />
      <div
        ref={attachSidewaysWheel}
        className="-mx-1 flex min-w-0 items-center self-stretch overflow-x-auto scrollbar-none"
      >
        <div className="flex w-max items-center gap-3 px-1">
          {!isPairedWebClientWindow() ? (
            <>
              <PluginStatusBarItems alignment="right" />
              <CaffeinateStatusSegment />
            </>
          ) : null}
          {showGitBlame ? <GitBlameStatusSegment /> : null}
          {showResourceUsage ? <ResourceUsageStatusSegment.WithFallback fallback={null} /> : null}
          {showPorts ? <PortsStatusSegment.WithFallback fallback={null} /> : null}
          {showSsh ? <RemoteHostStatus /> : null}
        </div>
      </div>

      {/* Why outside the scrolling strip: cleanup progress, resume and updates must stay in view at any width. */}
      <WorkspaceCleanupStatusChip />
      <StatusBarAttentionPill />

      {menuMounted ? (
        <StatusBarVisibilityMenu.WithFallback fallback={null} controller={controller} />
      ) : null}
    </div>
  )
}
