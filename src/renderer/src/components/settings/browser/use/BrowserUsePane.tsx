import { useCallback, useEffect } from 'react'
import { useShallow } from '@/store/shallow'
import { BROWSER_USE_ENABLED_STORAGE_KEY } from '@/lib/browser/browser-use-setup-state'
import { useAppStore } from '../../../../store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import '../../../../../../shared/orca-profiles/constants'
import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../../../../../shared/orca-profiles/orca-cloud-team-policy'
import { useOrcaTeamFeatureBlocked } from '@/lib/orca-team-policy'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { BROWSER_FAMILY_LABELS } from '../../../../../../shared/browser/browser-family-labels'
import { SettingsRow } from '../../form-controls/SettingsFormControls'
import { matchesSettingsSearch } from '../../search/settings-search'
import {
  BROWSER_USE_SETTINGS_TARGET_ID,
  getBrowserUsePaneSearchEntries
} from './browser-use-search'
import { BrowserUseComputerUseNotice } from './BrowserUseComputerUseNotice'
import { BrowserUseEnableSwitch } from './BrowserUseEnableSwitch'
import { selectExecutionHostDisplayLabel } from '@/runtime/hosts/display/execution-host-display-label'
import { translateBrowserSessionProfileLabel } from '@/lib/browser/profiles/browser-session-profile-label'
import { parseExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { BrowserUseCookieImportStep } from './BrowserUseCookieImportStep'
import {
  ensureBrowserUseImportProfile,
  selectBrowserUseImportTarget
} from './browser-use-import-target'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'

type BrowserUseSetupProps = {
  hostId: ExecutionHostId
  onConfigureMoreBrowsers?: () => void
  onOpenComputerUse?: () => void
}

export function BrowserUseSetup(props: BrowserUseSetupProps): React.JSX.Element {
  const t = useTranslate()
  const blocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.browserUse)
  if (blocked) {
    return (
      <div id={BROWSER_USE_SETTINGS_TARGET_ID}>
        <SettingsRow
          label={t('settings.browserUse.teamDisabled', 'Browser Use is turned off by your team.')}
          control={null}
        />
      </div>
    )
  }
  return <BrowserUseSetupContent {...props} />
}

function BrowserUseSetupContent({
  hostId,
  onConfigureMoreBrowsers,
  onOpenComputerUse
}: BrowserUseSetupProps): React.JSX.Element {
  const t = useTranslate()
  const computerUseBlocked = useOrcaTeamFeatureBlocked(ORCA_CLOUD_TEAM_POLICY_FLAGS.computerUse)
  const searchQuery = useAppStoreKey('settingsSearchQuery')
  const browserSessionProfiles = useAppStoreKey('browserSessionProfiles')
  const fetchBrowserSessionProfiles = appStoreActions.fetchBrowserSessionProfiles
  const browserSessionImportState = useAppStoreKey('browserSessionImportState')
  const settings = useAppStoreKey('settings')
  const updateSettings = appStoreActions.updateSettings

  const hostLabel = useAppStore((s) => selectExecutionHostDisplayLabel(s, hostId))
  const parsedHostId = parseExecutionHostId(hostId)
  const importDestinationRoute =
    parsedHostId?.kind === 'ssh'
      ? ({ kind: 'ssh', sshTargetId: parsedHostId.targetId, hostLabel } as const)
      : parsedHostId?.kind === 'runtime'
        ? ({
            kind: 'remote-runtime',
            hostLabel,
            environmentId: parsedHostId.environmentId
          } as const)
        : ({ kind: 'local' } as const)

  const browserUseEnabled = settings?.agentBrowserUseEnabled !== false

  const toggleBrowserUse = (value: boolean): void => {
    void updateSettings({ agentBrowserUseEnabled: value })
    localStorage.setItem(BROWSER_USE_ENABLED_STORAGE_KEY, value ? '1' : '0')
    if (value) {
      useAppStore.getState().recordFeatureInteraction('agent-browser-setup')
    }
  }

  useEffect(() => {
    if (!browserUseEnabled) {
      return
    }
    void fetchBrowserSessionProfiles()
  }, [browserUseEnabled, fetchBrowserSessionProfiles])

  // Why: the import lands where the current workspace's new tabs (and agents' tabs) open.
  const target = useAppStore(useShallow((s) => selectBrowserUseImportTarget(s, hostId)))
  const targetProfile = target.profileId
    ? browserSessionProfiles.find((p) => p.id === target.profileId)
    : undefined
  const cookiesImported = !!targetProfile?.source
  const targetProfileLabel = translateBrowserSessionProfileLabel(target.label, target.profileId)
  // Why the owner, not the id: a managed profile gaining its id mid-import is the same target.
  const importStepKey = `${hostId}|${
    target.managedOwnerKind
      ? `${target.managedOwnerKind}:${target.managedOwnerId}`
      : `profile:${target.profileId}`
  }`
  const prepareImport = useCallback(
    () => ensureBrowserUseImportProfile(useAppStore.getState, useAppStore.subscribe, hostId),
    [hostId]
  )

  const isImporting =
    target.profileId !== null &&
    browserSessionImportState?.profileId === target.profileId &&
    browserSessionImportState.status === 'importing'

  const showCookieImportStep = matchesSettingsSearch(searchQuery, [
    getBrowserUsePaneSearchEntries()[1]
  ])

  const sourceLabel = targetProfile?.source
    ? `${BROWSER_FAMILY_LABELS[targetProfile.source.browserFamily] ?? targetProfile.source.browserFamily}${targetProfile.source.profileName ? ` (${targetProfile.source.profileName})` : ''}`
    : null

  if (!browserUseEnabled) {
    return (
      <div
        id={BROWSER_USE_SETTINGS_TARGET_ID}
        className="flex items-center justify-between gap-4 py-3"
      >
        <div className="space-y-0.5">
          <p className="text-sm font-medium">
            {t('auto.components.settings.BrowserUsePane.507fdae102', 'Agent browser use')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.BrowserUsePane.96b91c6349',
              'Let coding agents drive this browser with your logins.'
            )}
          </p>
        </div>
        <BrowserUseEnableSwitch
          enabled={browserUseEnabled}
          onToggle={() => toggleBrowserUse(!browserUseEnabled)}
        />
      </div>
    )
  }

  return (
    <div id={BROWSER_USE_SETTINGS_TARGET_ID} className="space-y-3 py-4">
      <div className="flex items-center justify-between gap-3">
        <div className="space-y-0.5">
          <p className="text-sm font-semibold">
            {t('auto.components.settings.BrowserUsePane.507fdae102', 'Agent browser use')}
          </p>
          <p className="text-xs text-muted-foreground">
            {t(
              'auto.components.settings.BrowserUsePane.finishSteps',
              'Let coding agents drive this browser with your logins. Finish the steps below.'
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <BrowserUseEnableSwitch
            enabled={browserUseEnabled}
            onToggle={() => toggleBrowserUse(!browserUseEnabled)}
          />
        </div>
      </div>

      {onOpenComputerUse && !computerUseBlocked ? (
        <BrowserUseComputerUseNotice onOpenComputerUse={onOpenComputerUse} />
      ) : null}

      {showCookieImportStep ? (
        <BrowserUseCookieImportStep
          // Why keyed: a new host or target drops a pending import, so the dialog only opens where the text says.
          key={importStepKey}
          cookiesImported={cookiesImported}
          profileLabel={targetProfileLabel}
          reason={target.reason}
          prepareImport={prepareImport}
          isImporting={isImporting}
          sourceLabel={sourceLabel}
          destinationRoute={importDestinationRoute}
          onConfigureMoreBrowsers={onConfigureMoreBrowsers}
        />
      ) : null}
    </div>
  )
}
