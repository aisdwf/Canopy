import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { PluginListGroup } from './PluginListGroup'
import { matchesPluginSearch } from './plugin-list-entries'
import { usePluginManagerEntries } from './use-plugin-manager-entries'
import type { InstalledRowHandlers } from './PluginManagerRows'
import { usePluginHoverPrefetch } from '../state/use-plugin-hover-prefetch'
import { usePluginInstallAction } from '../state/use-plugin-install-action'
import {
  CatalogCard,
  CatalogNotice,
  PluginCardSkeletons,
  type CatalogCardHandlers
} from '../catalog/PluginCatalogGroups'
import { PluginPageMissing } from './PluginListEmptyStates'
import { PluginDetailPage } from '../page/PluginDetailPage'
import { useOrcaVersion, type PluginPageNavigation } from '../state/use-plugin-page-navigation'
import type { PluginLogsState } from '../state/use-plugin-logs'

// The shared plugin cards and details also accept catalog entries. Only expose installed ones here.
const noCatalogPreview = async () => ({ ok: false as const })
const noListings = async (): Promise<[]> => []

type PluginManagerProps = {
  plugins: readonly PluginHostListEntry[]
  pluginsLoading: boolean
  pluginsError: string | null
  busyPluginKeys: ReadonlySet<string>
  handlers: Omit<InstalledRowHandlers, 'onOpen' | 'onViewLogs' | 'onCheckUpdate'>
  onRefreshInstalled: () => Promise<void>
  /** Reloads after an install or update and opens review for any that now need it. */
  onInstalled: (pluginKeys: string | readonly string[]) => Promise<void>
  logsByPlugin: Readonly<Record<string, PluginLogsState>>
  onShowLogs: (pluginKey: string) => void
  onOpenShortcuts: () => void
  page: PluginPageNavigation
  onConsent: (
    pluginKey: string,
    reviewedFingerprint: string,
    decision: 'approve' | 'keep-disabled'
  ) => Promise<void>
}

export function PluginManager({
  plugins,
  pluginsLoading,
  pluginsError,
  busyPluginKeys,
  handlers,
  onRefreshInstalled,
  onInstalled,
  logsByPlugin,
  onShowLogs,
  onOpenShortcuts,
  page,
  onConsent
}: PluginManagerProps): React.JSX.Element {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const { openKey, open, back } = page
  const openEntry = (pluginKey: string): void => {
    open(pluginKey)
    if (plugins.find((plugin) => plugin.pluginKey === pluginKey)?.hasWorker) {
      onShowLogs(pluginKey)
    }
  }
  const install = usePluginInstallAction({ fetchPreview: noCatalogPreview, onInstalled })
  const prefetch = usePluginHoverPrefetch(noCatalogPreview)
  const orcaVersion = useOrcaVersion()
  const entries = usePluginManagerEntries(plugins, [], [], orcaVersion, t)
  const installed = entries.installed.filter((entry) =>
    matchesPluginSearch(entry, search.trim(), t)
  )
  const rowHandlers: InstalledRowHandlers = {
    ...handlers,
    onOpen: openEntry,
    onViewLogs: openEntry,
    onCheckUpdate: (entry) => openEntry(entry.pluginKey)
  }
  const cardHandlers: CatalogCardHandlers = {
    install,
    prefetch,
    openEntry,
    orcaVersion,
    refreshing: false,
    installedHandlers: rowHandlers,
    busyPluginKeys
  }
  const installedTitle = t('auto.components.settings.PluginManager.installed', 'Installed')
  const installedGroup = pluginsLoading ? (
    <PluginListGroup layout="grid" title={installedTitle} showHeading={false}>
      <PluginCardSkeletons />
    </PluginListGroup>
  ) : pluginsError ? (
    <PluginListGroup
      title={installedTitle}
      showHeading={false}
      notice={
        <CatalogNotice
          tone="error"
          title={t(
            'auto.components.settings.PluginManager.installedFailedTitle',
            'Couldn’t read your installed plugins.'
          )}
          body={pluginsError}
          actions={
            <Button variant="ghost" size="xs" onClick={() => void onRefreshInstalled()}>
              {t('auto.components.settings.PluginManager.retry', 'Retry')}
            </Button>
          }
        />
      }
    />
  ) : installed.length === 0 ? (
    <p className="py-8 text-center text-sm text-muted-foreground">
      {search.trim()
        ? t('myHarness.noPlugins', 'No matching plugins')
        : t('myHarness.emptyPlugins', 'Add a plugin from a local folder.')}
    </p>
  ) : (
    <PluginListGroup layout="grid" title={installedTitle} showHeading={false}>
      {installed.map((entry) => (
        <CatalogCard key={entry.pluginKey} entry={entry} handlers={cardHandlers} />
      ))}
    </PluginListGroup>
  )

  const openedEntry = entries.installed.find((entry) => entry.pluginKey === openKey)
  if (openKey && !openedEntry) {
    return <PluginPageMissing loading={pluginsLoading} onBack={back} />
  }
  if (openedEntry) {
    return (
      <PluginDetailPage
        key={openedEntry.pluginKey}
        entry={openedEntry}
        busy={busyPluginKeys.has(openedEntry.pluginKey)}
        orcaVersion={orcaVersion}
        logsState={logsByPlugin[openedEntry.pluginKey]}
        handlers={rowHandlers}
        fetchPreview={noCatalogPreview}
        install={install}
        refreshing={false}
        reloadCatalog={noListings}
        onConsent={onConsent}
        onBack={back}
        hasPreviousPage={page.previousKey !== null}
        onOpenShortcuts={onOpenShortcuts}
        entries={entries}
        onOpenPlugin={openEntry}
      />
    )
  }
  const label = t('myHarness.pluginSearch', 'Search installed plugins')
  return (
    <div className="@container/plugin-catalog space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-medium">
          {t('myHarness.localPlugins', 'Local plugins')}
        </h2>
        {plugins.length > 0 ? (
          <Input
            className="max-w-xs"
            type="search"
            aria-label={label}
            placeholder={label}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('myHarness.refresh', 'Refresh')}
          disabled={pluginsLoading}
          onClick={() => void onRefreshInstalled()}
        >
          <RefreshCw className="size-4" />
        </Button>
      </div>
      {installedGroup}
    </div>
  )
}
