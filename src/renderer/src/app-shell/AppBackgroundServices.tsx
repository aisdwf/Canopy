import { useEffect } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { LazyBackgroundService } from './LazyBackgroundService'
import { SavedHostScopeWidenGate } from '../components/sidebar/worktree-list/listing/SavedHostScopeWidenGate'
import { RemoteHostBrowserControlNoticeHost } from '../components/browser-pane/remote-host-control/RemoteHostBrowserControlNoticeHost'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { ActiveWorkspaceSyncGate } from './ActiveWorkspaceSyncGate'
import { useBotsEnabled, useHasListedBot, useHasSyncedConnectorBot } from '../lib/bot-catalog'
import { isPairedWebClientWindow } from './chrome/desktop-window-chrome'
import { RightSidebarBotBadgeSource } from '../components/right-sidebar/activity-bar/right-sidebar-bot-badge-source-lazy'

// Session readiness never reverts, so mounting at ready matches the old enabled flag.
const WorkspacePortScanner = lazy(() =>
  import('../components/ports/WorkspacePortScanner').then((module) => ({
    default: module.WorkspacePortScanner
  }))
)
// Linux and Windows never load the macOS permission prompts.
const MacosTccPromptNoticeHost = lazy(() =>
  import('../hooks/MacosTccPromptNoticeHost').then((module) => ({
    default: module.MacosTccPromptNoticeHost
  }))
)
// Mounting runs a full publish, so bots turned on (or loaded) late miss no mascot.
const BotSlackIconsPublisher = lazy(() =>
  import('../components/bots/connectors/BotSlackIconsPublisher').then((module) => ({
    default: module.BotSlackIconsPublisher
  }))
)
// Headless native-chat projections reconcile from store state on mount, so they need not ship in the boot graph.
const NativeChatVisualGuestThemePublisher = lazy(() =>
  import('../components/native-chat/media/visuals/NativeChatVisualGuestThemePublisher').then(
    (module) => ({ default: module.NativeChatVisualGuestThemePublisher })
  )
)
const StructuredAgentSessionStatusBridge = lazy(() =>
  import('../components/native-chat/session/status/StructuredAgentSessionStatusBridge').then(
    (module) => ({ default: module.StructuredAgentSessionStatusBridge })
  )
)
const StructuredAgentSessionAttentionBridge = lazy(() =>
  import('../components/native-chat/session/attention/StructuredAgentSessionAttentionBridge').then(
    (module) => ({ default: module.StructuredAgentSessionAttentionBridge })
  )
)
/** Isolate high-churn subscriptions from App rendering; services outlive their consuming surfaces. */
export function AppBackgroundServices(): React.JSX.Element {
  const workspaceSessionReady = useAppStoreKey('workspaceSessionReady')
  const desktop = !isPairedWebClientWindow()
  // A Slack-linked bot's colored or dressed mascot is drawn here, from the bots list once anything loads it.
  const botsEnabled = useBotsEnabled()
  // Bots with no synced connector have no icon to draw, so the publisher stays unloaded until one is listed.
  const hasSyncedBot = useHasSyncedConnectorBot(botsEnabled)
  const hasListedBot = useHasListedBot(botsEnabled)
  const warmBotBadges = botsEnabled && hasListedBot
  useEffect(() => {
    // Warm so a later-opened right sidebar shows any bot's badges without a 0-to-N jump.
    if (warmBotBadges) {
      RightSidebarBotBadgeSource.preload()
    }
  }, [warmBotBadges])
  return (
    <>
      <LazyBackgroundService boundaryId="app.background.native-chat-visual-guest-theme">
        <NativeChatVisualGuestThemePublisher />
      </LazyBackgroundService>
      {workspaceSessionReady ? (
        <LazyBackgroundService boundaryId="app.background.workspace-port-scanner">
          <WorkspacePortScanner />
        </LazyBackgroundService>
      ) : null}
      <ActiveWorkspaceSyncGate />
      {desktop && window.api?.platform?.get().platform === 'darwin' ? (
        <LazyBackgroundService boundaryId="app.background.macos-tcc-prompt-notice">
          <MacosTccPromptNoticeHost />
        </LazyBackgroundService>
      ) : null}
      <RemoteHostBrowserControlNoticeHost />
      <SavedHostScopeWidenGate />
      {botsEnabled && hasSyncedBot ? (
        <LazyBackgroundService boundaryId="app.background.bot-slack-icons-publisher">
          <BotSlackIconsPublisher />
        </LazyBackgroundService>
      ) : null}
      <LazyBackgroundService boundaryId="app.background.structured-session-status">
        <StructuredAgentSessionStatusBridge />
      </LazyBackgroundService>
      {/* Background chats have no mounted pane but still need completion attention. */}
      <LazyBackgroundService boundaryId="app.background.structured-session-attention">
        <StructuredAgentSessionAttentionBridge />
      </LazyBackgroundService>
    </>
  )
}
