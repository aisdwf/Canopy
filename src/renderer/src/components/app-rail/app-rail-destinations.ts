import { appStoreActions } from '@/store/actions'
import type { AppState } from '@/store/types'
import { useAppStore } from '@/store/index'
import {
  shouldShowArtifactsButton,
  shouldShowAutomationsButton,
  shouldShowMobileButton,
  shouldShowSkillsButton
} from '@/components/sidebar/chrome/SidebarNav'
import { navigateFromRail } from './app-rail-navigation'
import { shouldShowPluginsRailPage } from './plugins-rail-page-visibility'
import { APP_RAIL_DESTINATION_IDS as pages } from './app-rail-layout'

// SVN has a separate navigation button within the Tasks page.
export const APP_RAIL_DESTINATION_IDS = pages.flatMap<AppRailDestinationId>((id) =>
  id === 'tasks' ? [id, 'svn' as const] : [id]
)
export type AppRailDestinationId = (typeof pages)[number] | 'svn'

// The same visibility preferences the list rows read.
const DESTINATION_VISIBLE: Record<
  AppRailDestinationId,
  (settings: AppState['settings']) => boolean
> = {
  svn: (settings) => settings?.showSvnButton !== false,
  tasks: (settings) => settings?.showTasksButton !== false,
  automations: shouldShowAutomationsButton,
  artifacts: shouldShowArtifactsButton,
  skills: shouldShowSkillsButton,
  plugins: shouldShowPluginsRailPage,
  mobile: shouldShowMobileButton
}

// The settings Settings' "Show … button" switches write, so Customize persists through the same path.
const DESTINATION_SETTING: Record<
  AppRailDestinationId,
  | 'showSvnButton'
  | 'showTasksButton'
  | 'showAutomationsButton'
  | 'showArtifactsButton'
  | 'showSkillsButton'
  | 'showPluginsButton'
  | 'showMobileButton'
> = {
  svn: 'showSvnButton',
  tasks: 'showTasksButton',
  automations: 'showAutomationsButton',
  artifacts: 'showArtifactsButton',
  skills: 'showSkillsButton',
  plugins: 'showPluginsButton',
  mobile: 'showMobileButton'
}

/** Show or hide a rail page. Like Settings' switch, hiding the current page leaves it open; only the button goes. */
export function setRailDestinationShown(id: AppRailDestinationId, shown: boolean): void {
  appStoreActions.updateAppRailPreferences({ [DESTINATION_SETTING[id]]: shown })
}

const DESTINATION_OPEN: Record<AppRailDestinationId, (state: AppState) => void> = {
  svn: (state) => state.openTaskPage({ svnBoard: true }),
  tasks: (state) => state.openTaskPage(),
  automations: (state) => state.openAutomationsPage(),
  artifacts: (state) => state.openArtifactsPage(),
  skills: (state) => state.openSkillsPage(),
  plugins: (state) => state.openPluginsPage(),
  mobile: (state) => state.openMobilePage()
}

function isRailDestinationId(value: string): value is AppRailDestinationId {
  return APP_RAIL_DESTINATION_IDS.some((id) => id === value)
}

export function isRailDestinationShown(
  s: Pick<AppState, 'settings'> & Partial<Pick<AppState, 'appRailPreview'>>,
  id: AppRailDestinationId
): boolean {
  if (
    id === 'mobile' ||
    id === 'artifacts' ||
    (id === 'skills' && !s.settings?.skillsPageAvailable)
  ) {
    return false
  }
  return (
    s.appRailPreview?.preferences[DESTINATION_SETTING[id]] ?? DESTINATION_VISIBLE[id](s.settings)
  )
}

/** Shown destinations in rail order, joined into one string so the subscription compares a primitive. */
export function selectShownRailDestinationsKey(
  s: Pick<AppState, 'settings'> & Partial<Pick<AppState, 'appRailPreview'>>
): string {
  return APP_RAIL_DESTINATION_IDS.filter((id) => isRailDestinationShown(s, id)).join(',')
}

export function shownRailDestinationsFromKey(key: string): AppRailDestinationId[] {
  const shown = key.split(',')
  return APP_RAIL_DESTINATION_IDS.filter((id) => shown.includes(id))
}

export const selectCurrentRailDestination = (s: AppState): AppRailDestinationId | null =>
  s.activeView === 'tasks' && s.taskPageData?.svnBoard
    ? 'svn'
    : isRailDestinationId(s.activeView)
      ? s.activeView
      : null

/**
 * Open a rail destination. From Settings this runs only after its discard check approves, and Settings closes first so
 * the destination's own Close returns to the view before Settings rather than into Settings. An already-current
 * destination is left as it is: re-opening would reset its page state.
 */
export function activateRailDestination(id: AppRailDestinationId): void {
  navigateFromRail(() => {
    if (useAppStore.getState().activeView === 'settings') {
      useAppStore.getState().closeSettingsPage()
    }
    const state = useAppStore.getState()
    if (selectCurrentRailDestination(state) === id) {
      return
    }
    DESTINATION_OPEN[id](state)
  })
}
