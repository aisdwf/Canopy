// Keep Electron imports out: both desktop and orcad bundle these account services.
import { setAntigravityAccountSwitchingEnabled } from '../../antigravity/native-account-host'
import { getClaudeAgentViewService } from '../../claude/agent-view/agent-view-service'
import {
  ensureAgentHookBirthProof,
  pendingAgentHookBirthProof
} from '../../agent-hooks/installation/agent-hook-birth-proof'
import { createAgentViewReconciler } from './provider-agent-view-reconcile'
import type { Store } from '../../persistence/loading-store/store'
import { RateLimitService } from '../../rate-limits/service/rate-limit-service'
import { CodexRuntimeHomeService } from '../../codex-accounts/runtime-home-service'
import { CodexAccountService } from '../../codex-accounts/service'
import { ClaudeRuntimeAuthService } from '../../claude-accounts/runtime-auth-service'
import { ClaudeAccountService } from '../../claude-accounts/service'
import type { ClaudeStatusLineRateLimits } from '../../../shared/agent-usage/rate-limits/claude-statusline-rate-limits'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  installStatusBarUsagePolicySync,
  type ProviderAccountStatusBarVisibilitySource
} from './status-bar-usage-policy-sync'

export { installStatusBarUsagePolicySync, type ProviderAccountStatusBarVisibilitySource }

export type ProviderAccountServices = {
  rateLimits: RateLimitService
  codexRuntimeHome: CodexRuntimeHomeService
  codexAccounts: CodexAccountService
  claudeRuntimeAuth: ClaudeRuntimeAuthService
  claudeAccounts: ClaudeAccountService
}

export function createProviderAccountServices(
  store: Store,
  options: {
    codexAccountLifecycle?: ConstructorParameters<typeof CodexAccountService>[3]
    setClaudeStatusLineListener: (listener: (event: ClaudeStatusLineRateLimits) => void) => void
    statusBarVisibility?: ProviderAccountStatusBarVisibilitySource
    readingsFilePath?: string
  }
): ProviderAccountServices {
  const agentView = getClaudeAgentViewService()
  const reconcileAgentView = createAgentViewReconciler(store, agentView)
  reconcileAgentView(ensureAgentHookBirthProof(store))
  const rateLimits = new RateLimitService()
  rateLimits.setProviderUsagePolicyResolver(() => 'disabled')
  setAntigravityAccountSwitchingEnabled(() => false)
  const codexRuntimeHome = new CodexRuntimeHomeService(store)
  const codexAccounts = new CodexAccountService(store, rateLimits, codexRuntimeHome, {
    ...options.codexAccountLifecycle,
    // Reauthenticating a managed Codex account rewrites auth.json in place; recycle stale app-servers.
    onAccountReauthenticated: async (account) => {
      try {
        await options.codexAccountLifecycle?.onAccountReauthenticated?.(account)
      } catch (error: unknown) {
        console.warn('[accounts] Codex reauthentication lifecycle hook failed:', error)
      }
      try {
        const [
          { retireCodexAuthForHome },
          { releaseIdleChatsOnOtherAccount },
          { normalizeRuntimePathForComparison }
        ] = await Promise.all([
          import('../../codex/structured/launch/codex-auth-retirement'),
          import('../../native-chat/agent-session-wire/host/structured-agent-session-account-switch'),
          import('../../../shared/file-access/cross-platform-path')
        ])
        retireCodexAuthForHome(account.codexHome, account.accountId)
        const targetHome = normalizeRuntimePathForComparison(account.codexHome)
        await releaseIdleChatsOnOtherAccount(
          getStructuredAgentSessionHost(),
          'codex',
          () => true,
          (homePath) => normalizeRuntimePathForComparison(homePath) === targetHome
        )
      } catch (error: unknown) {
        console.warn('[accounts] Failed to recycle Codex chats after reauthentication:', error)
      }
    }
  })
  const claudeRuntimeAuth = new ClaudeRuntimeAuthService(store)
  const claudeAccounts = new ClaudeAccountService(store, rateLimits, claudeRuntimeAuth)
  store.onSettingsChanged((updates, settings) => {
    reconcileAgentView(pendingAgentHookBirthProof(), settings)
    if (
      'agentHookAdmission' in updates ||
      'agentStatusHooksEnabled' in updates ||
      'disabledTuiAgents' in updates
    ) {
      claudeRuntimeAuth.router.resumeDeferredHooks()
    }
  })
  return { rateLimits, codexRuntimeHome, codexAccounts, claudeRuntimeAuth, claudeAccounts }
}
