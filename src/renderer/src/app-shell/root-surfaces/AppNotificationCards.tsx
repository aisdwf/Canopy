import type { JSX } from 'react'
import type { TopLevelView } from '../../../../shared/ui-chrome/ui-chrome-types'
import { NotificationCardStack } from '../../components/notifications/NotificationCardStack'
import { WorkspaceCleanupRunCard } from '../../components/workspace-cleanup/removal/run/WorkspaceCleanupRunCard'
import { OverlayBoundary } from './app-root-surface-boundaries'

export function AppNotificationCards({ activeView }: { activeView: TopLevelView }): JSX.Element {
  return (
    <NotificationCardStack>
      <OverlayBoundary boundaryId="overlay.workspace-cleanup-run" resetKey={activeView}>
        <WorkspaceCleanupRunCard />
      </OverlayBoundary>
    </NotificationCardStack>
  )
}
