import { join } from 'node:path'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { createDesktopCodexSessionMigration } from '../../codex/history/backfill/desktop-codex-session-migration'
import { KeybindingService } from '../../keybindings/keybinding-service'
import { getUnavailableKeybindingActionIds } from '../../../shared/keybindings/keybinding-feature-gates'
import { hiddenKeybindingActionIds } from '../../../shared/keybindings/hidden-actions'
import { createProviderAccountServices } from '../../providers/accounts/provider-account-services'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { setAgentBrowserUseEnabledResolver } from '../../browser/browser-team-policy'
import { setGiteaApiBaseUrlResolver } from '../../gitea/auth-config'
import { whenBrowserHubLoaded } from '../../browser/hub/browser-hub-loader'
import type { DesktopCore } from '../../core-desktop/desktop-core'
import type { Store } from '../../persistence/loading-store/store'
import { areFloatingWorkspaceShortcutsActive } from '../../../shared/settings/floating-workspace-cohort'
import { createDesktopOrcaAccountService } from '../desktop-orca-account-service'
import { setBotToolSignInBrowser } from '../../bots/tool-oauth/bot-tool-sign-in-browser-slot'
import { createDesktopStatusBarVisibilitySource } from '../../window/window-list/window-status-bar-visibility'

export type DesktopAccountServiceDeps = {
  store: Store
  homePath: string
  isQuitting: () => boolean
  openExternal: (url: string) => Promise<void>
}

export async function initializeMainProcessAccountServices(
  core: DesktopCore,
  { store, homePath, isQuitting, openExternal }: DesktopAccountServiceDeps
): Promise<void> {
  if (!core.claudeUsage || !core.codexUsage) {
    throw new Error('Usage stores must be initialized before account services')
  }
  core.codexSessionMigration = createDesktopCodexSessionMigration(
    store,
    () => core.codexRuntimeHome,
    isQuitting
  )
  const services = createProviderAccountServices(store, {
    codexAccountLifecycle: { onHostSystemDefaultSelected: core.codexSessionMigration.requestRun },
    setClaudeStatusLineListener: (listener) =>
      agentHookServer.setClaudeStatusLineListener(listener),
    statusBarVisibility: createDesktopStatusBarVisibilitySource(),
    readingsFilePath: join(getCanonicalUserDataPath(), 'orca-usage-readings.json')
  })
  core.rateLimits = services.rateLimits
  core.codexRuntimeHome = services.codexRuntimeHome
  core.codexAccounts = services.codexAccounts
  core.claudeRuntimeAuth = services.claudeRuntimeAuth
  core.claudeAccounts = services.claudeAccounts
  core.orcaAccount = createDesktopOrcaAccountService(openExternal)
  setBotToolSignInBrowser(openExternal)
  core.keybindings = new KeybindingService({
    homePath,
    getLegacyOverrides: () => store.getSettings().keybindings,
    legacyTabSwitchDefaults: store.getSettings().tabSwitchKeybindingSeed === 'legacy',
    legacySearchDefaults:
      (process.platform === 'darwin'
        ? store.getSettings().searchKeybindingSeed
        : store.getSettings().nonMacSearchKeybindingSeed) === 'legacy',
    getFloatingWorkspaceShortcutsActive: () =>
      areFloatingWorkspaceShortcutsActive(store.getSettings()),
    getUnavailableActionIds: () => getUnavailableKeybindingActionIds(store.getSettings()),
    getHiddenActionIds: () => hiddenKeybindingActionIds(store.getSettings())
  })
  // Map first, then the predicate committed with it, so guests never pair a stale map with it.
  whenBrowserHubLoaded(({ browserManager }) =>
    browserManager.setSettingsResolver(() => ({
      keybindings: core.keybindings?.getOverrides(),
      floatingWorkspaceShortcutsActive:
        core.keybindings?.committedFloatingWorkspaceShortcutsActive()
    }))
  )
  setAgentBrowserUseEnabledResolver(() => store.getSettings().agentBrowserUseEnabled !== false)
  setGiteaApiBaseUrlResolver(() => store.getSettings().giteaApiBaseUrl)
}
