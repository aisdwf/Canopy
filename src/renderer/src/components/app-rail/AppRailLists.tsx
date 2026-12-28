import { Layers } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { selectBotsListed } from '../sidebar/sidebar-section-visibility'
import { ActivityRailButton } from './ActivityRailButton'
import { BotsRailButton } from './BotsRailButton'
import {
  AppRailButton,
  RailItem,
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  type AppRailItemId
} from './AppRailButton'
import { WORKSPACE_LIST_REGION_ID } from './app-rail-layout'
import { navigateToRailList } from './app-rail-navigation'
import { decodeRailListState } from './app-rail-list-state'
import { useWorkspaceListRegionPresent } from './workspace-list-region-presence'

export function useRailLists(railListState: number) {
  const {
    workspacesActive,
    listShowsWorkspaces,
    botsActive,
    listShowsBots,
    activityActive,
    activityInbox
  } = decodeRailListState(railListState)
  const botsVisible = useAppStoreFields(['settings', 'orcaProfileAuthStatus'], selectBotsListed)
  const lists = [
    ...(botsVisible
      ? [
          {
            id: 'bots' as const,
            Button: BotsRailButton,
            active: !!botsActive,
            shown: !!listShowsBots
          }
        ]
      : []),
    ...(activityInbox
      ? [
          {
            id: 'activity' as const,
            Button: ActivityRailButton,
            active: activityActive,
            shown: !listShowsWorkspaces && !listShowsBots
          }
        ]
      : [])
  ]
  return { lists, workspacesActive, listShowsWorkspaces }
}

export function AppRailLists({
  workspacesActive,
  listShowsWorkspaces,
  lists,
  listVisible,
  tabStopItem
}: ReturnType<typeof useRailLists> & { listVisible: boolean; tabStopItem: AppRailItemId }) {
  const t = useTranslate()
  const workspacesLabel = t('appRail.workspaces', 'Workspaces')
  const listRegionPresent = useWorkspaceListRegionPresent()
  return (
    <>
      <RailItem tooltip={workspacesLabel}>
        <AppRailButton
          itemId="workspaces"
          icon={
            <Layers
              size={APP_RAIL_ICON_SIZE}
              strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
              aria-hidden
            />
          }
          label={workspacesLabel}
          active={workspacesActive}
          // Expansion describes only the content actually in the list column.
          aria-expanded={listShowsWorkspaces ? listVisible : undefined}
          aria-controls={
            listShowsWorkspaces && listRegionPresent ? WORKSPACE_LIST_REGION_ID : undefined
          }
          tabStop={tabStopItem === 'workspaces'}
          onClick={() => navigateToRailList('workspaces')}
        />
      </RailItem>
      {lists.map(({ id, Button, active, shown }) => (
        <Button
          key={id}
          active={active}
          expanded={shown ? listVisible : undefined}
          controls={shown && listRegionPresent ? WORKSPACE_LIST_REGION_ID : undefined}
          tabStop={tabStopItem === id}
          onClick={() => navigateToRailList(id)}
        />
      ))}
    </>
  )
}
