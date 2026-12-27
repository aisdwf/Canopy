import { useEffect } from 'react'
import { useShallow } from '@/store/shallow'
import { getLocalPreflightContext } from '@/runtime/hosts/preflight/local-preflight-context'
import { localPreflightContextKey } from '@/runtime/hosts/preflight/local-preflight-context-key'
import { getEnvironmentRuntimeIdentityKey } from '@/runtime/hosts/observations/provider-runtime-context'
import type { SettingsHostScope } from '@/components/settings/host-scope/settings-host-scope'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { appStoreActions } from '@/store/actions'

export function useIntegrationProviderStatusRefresh(
  _hostScope?: SettingsHostScope,
  reviewHostScope?: SettingsHostScope
): boolean {
  const preflightStatusChecked = useAppStoreKey('preflightStatusChecked')
  const preflightStatusContextKey = useAppStoreKey('preflightStatusContextKey')
  const refreshPreflightStatus = appStoreActions.refreshPreflightStatus
  const { expectedPreflightContextKey, storePreflightRuntimeKey } = useAppStore(
    useShallow((s) => {
      const context = getLocalPreflightContext(s)
      return {
        expectedPreflightContextKey: localPreflightContextKey(context),
        storePreflightRuntimeKey: context?.runtimeContextKey
      }
    })
  )
  const reviewTarget = reviewHostScope?.target
  const storeOwnsReviewTarget =
    reviewTarget?.kind === 'environment'
      ? storePreflightRuntimeKey?.startsWith(
          `${getEnvironmentRuntimeIdentityKey(reviewTarget.environmentId)}#`
        )
      : storePreflightRuntimeKey === undefined
  const usesStorePreflight =
    !reviewHostScope || (reviewHostScope.available && storeOwnsReviewTarget === true)
  const preflightStatusCurrent = preflightStatusContextKey === expectedPreflightContextKey
  useEffect(() => {
    const pending = useAppStore.getState().preflightStatus?.gitea?.loginShellPending
    if (usesStorePreflight && (!preflightStatusCurrent || !preflightStatusChecked || pending)) {
      void refreshPreflightStatus()
    }
  }, [
    usesStorePreflight,
    preflightStatusChecked,
    preflightStatusCurrent,
    expectedPreflightContextKey,
    refreshPreflightStatus
  ])
  return usesStorePreflight
}
