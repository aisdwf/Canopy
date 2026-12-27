import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { SourceControlGroupOrder } from '../../../../../shared/ui-chrome/ui-chrome-types'
import { normalizeSourceControlGroupOrder } from '../../../../../shared/source-control/listing/source-control-group-order'
import { useAppStoreKey } from '@/store/use-app-store-keys'

import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { BranchPrefixSetting } from './BranchPrefixSetting'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { matchesSettingsSearch } from '../search/settings-search'
import {
  CompareAgainstUpstreamSetting,
  compareAgainstUpstreamMatchesSearch
} from './CompareAgainstUpstreamSetting'
import {
  getBranchPrefixSearchEntry,
  getKeepLocalMainUpToDateSearchEntry,
  getSourceControlGroupOrderSearchEntry
} from './git-search'
import { KeepLocalMainUpToDateSetting } from './KeepLocalMainUpToDateSetting'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'

type GitPaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
  displayedGitUsername: string
  /** The host whose workspace creates read the branch rows. */
  hostScope: SettingsHostScope
  settingsSearchQuery?: string
}

export function SourceControlGroupOrderSetting({
  settings,
  updateSettings
}: {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const value = normalizeSourceControlGroupOrder(settings.sourceControlGroupOrder)
  const title = t('auto.components.settings.GitPane.53a0daed73', 'Source control group order')
  const description = t(
    'auto.components.settings.GitPane.sourceControlGroupOrderDescription',
    'Choose whether Staged Changes or Changes appear first in Source Control.'
  )

  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={getSourceControlGroupOrderSearchEntry().keywords}
      className="max-w-none"
    >
      <SettingsRow
        label={title}
        description={description}
        alignTop
        control={
          <SettingsSegmentedControl<SourceControlGroupOrder>
            value={value}
            onChange={(nextValue) => {
              if (nextValue !== value) {
                void updateSettings({ sourceControlGroupOrder: nextValue })
              }
            }}
            ariaLabel={title}
            size="sm"
            options={[
              {
                value: 'changes-first',
                label: t('auto.components.settings.GitPane.changesFirst', 'Changes first')
              },
              {
                value: 'staged-first',
                label: t('auto.components.settings.GitPane.stagedFirst', 'Staged first')
              }
            ]}
          />
        }
      />
    </SearchableSetting>
  )
}

export function GitPane({
  settings,
  updateSettings,
  displayedGitUsername,
  hostScope,
  settingsSearchQuery
}: GitPaneProps): React.JSX.Element | null {
  useUiLanguageRevision()
  const storeSearchQuery = useAppStoreKey('settingsSearchQuery')
  const searchQuery = settingsSearchQuery ?? storeSearchQuery

  const visibleSections = [
    matchesSettingsSearch(searchQuery, getBranchPrefixSearchEntry()) ? (
      <BranchPrefixSetting
        // A fresh row per host, so one host's unsaved draft never shows on another.
        key={`branch-prefix:${runtimeTargetEnvironmentId(hostScope.target) ?? 'local'}`}
        hostScope={hostScope}
        settings={settings}
        updateSettings={updateSettings}
        displayedGitUsername={displayedGitUsername}
      />
    ) : null,
    matchesSettingsSearch(searchQuery, getKeepLocalMainUpToDateSearchEntry()) ? (
      <KeepLocalMainUpToDateSetting
        key={`refresh-base-ref:${runtimeTargetEnvironmentId(hostScope.target) ?? 'local'}`}
        hostScope={hostScope}
        settings={settings}
        updateSettings={updateSettings}
      />
    ) : null,
    matchesSettingsSearch(searchQuery, getSourceControlGroupOrderSearchEntry()) ? (
      <SourceControlGroupOrderSetting
        key="source-control-group-order"
        settings={settings}
        updateSettings={updateSettings}
      />
    ) : null,
    compareAgainstUpstreamMatchesSearch(searchQuery) ? (
      <CompareAgainstUpstreamSetting
        key="compare-against-upstream"
        settings={settings}
        updateSettings={updateSettings}
      />
    ) : null
  ].filter(Boolean)

  if (visibleSections.length === 0) {
    return null
  }

  return <SettingsGroup>{visibleSections}</SettingsGroup>
}
