import { useMemo } from 'react'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { MessagesSquare } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  AppRailButton,
  RailItem
} from './AppRailButton'
import type { ActivityRailButton } from './ActivityRailButton'

export function BotsRailButton({
  active,
  expanded,
  controls,
  tabStop,
  onClick
}: React.ComponentProps<typeof ActivityRailButton>) {
  const t = useTranslate()
  const label = t('bots.section.title', 'Bots')
  const roster = useBots(true, 'roster')
  const groups = useBotGroups()
  const homes = useMemo(
    () =>
      new Set(
        [...roster, ...groups].map((owner) =>
          JSON.stringify([owner.hostId, owner.folderWorkspaceId])
        )
      ),
    [roster, groups]
  )
  const unread = useAppStoreKey('folderWorkspaces', (folders) =>
    folders.some(
      (folder) =>
        folder.isUnread &&
        homes.has(JSON.stringify([folder.executionHostId ?? LOCAL_EXECUTION_HOST_ID, folder.id]))
    )
  )
  return (
    <RailItem tooltip={label}>
      <AppRailButton
        itemId="bots"
        className="relative"
        icon={
          <>
            <MessagesSquare
              size={APP_RAIL_ICON_SIZE}
              strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
              aria-hidden
            />
            {unread && (
              <span
                aria-hidden
                className="pointer-events-none absolute top-[5px] right-[5px] size-[7px] rounded-full bg-unread ring-2 ring-worktree-sidebar"
              />
            )}
          </>
        }
        label={label}
        active={active}
        aria-expanded={expanded}
        aria-controls={controls}
        tabStop={tabStop}
        onClick={onClick}
      />
    </RailItem>
  )
}
