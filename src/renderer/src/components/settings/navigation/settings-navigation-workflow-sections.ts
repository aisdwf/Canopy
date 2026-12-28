import { getAutomationsSettingsSearchEntries } from '@/components/settings/automations/automations-settings-search'
import {
  getBrowserPaneCombinedSearchEntries,
  getRemoteBrowserPaneSearchEntries
} from '@/components/settings/browser/browser-pane-search'
import { getGitPaneSearchEntries } from '@/components/settings/source-control/git-search'
import { getQuickCommandsPaneSearchEntries } from '@/components/settings/quick-commands/quick-commands-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import { CalendarClock, GitBranch, Globe, History, Play, SquareTerminal } from 'lucide-react'
import type { SettingsNavigationBuildOptions } from './settings-navigation-build-options'

export function buildWorkflowSettingsSections(
  { isWebClient, showLocalBrowserSettings }: SettingsNavigationBuildOptions,
  terminalPaneSearchEntries: SettingsNavSection['searchEntries'],
  t: Translate = translate
): SettingsNavSection[] {
  const showDesktopOnlySettings = !isWebClient
  return [
    {
      id: 'automations',
      title: t('auto.hooks.useSettingsNavigationMetadata.automationsTitle', 'Automations'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.automationsDescription',
        'Schedule agent work and choose whether Automations appears in the sidebar.'
      ),
      icon: CalendarClock,
      searchEntries: getAutomationsSettingsSearchEntries(),
      group: 'workflows'
    },
    {
      id: 'session-history',
      title: t('sessionHistory.settings.title', 'Agent Session Search'),
      description: t(
        'sessionHistory.settings.description',
        'Search agent conversations and actions here and on paired servers.'
      ),
      icon: History,
      searchEntries: [
        {
          title: t('sessionHistory.settings.indexComputers', 'Search inside sessions'),
          description: t(
            'sessionHistory.settings.searchDescription',
            'Turn on session search for this computer and paired servers, or clear search data.'
          )
        }
      ],
      group: 'workflows'
    },
    {
      id: 'git',
      title: t('auto.hooks.useSettingsNavigationMetadata.09607cb0fe', 'Git & Source Control'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.ab4b21b58e',
        'Branch names, comparison base, and change groups.'
      ),
      icon: GitBranch,
      searchEntries: getGitPaneSearchEntries(),
      group: 'workflows'
    },
    {
      id: 'terminal',
      title: t('auto.hooks.useSettingsNavigationMetadata.a9fb10afca', 'Terminal'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.c33bfd664c',
        'Shells, renderer, sessions, and terminal behavior.'
      ),
      icon: SquareTerminal,
      searchEntries: terminalPaneSearchEntries,
      group: 'workflows'
    },
    {
      id: 'quick-commands',
      title: t('auto.hooks.useSettingsNavigationMetadata.3fc3db144f', 'Quick Commands'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.42ae40842f',
        'Saved terminal commands, scoped globally or per project.'
      ),
      icon: Play,
      searchEntries: getQuickCommandsPaneSearchEntries(),
      group: 'workflows'
    },
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'browser',
            title: t('auto.hooks.useSettingsNavigationMetadata.8c197f74a1', 'Browser'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.e815fd01bd',
              'Home page, link routing, and session cookies.'
            ),
            icon: Globe,
            searchEntries: showLocalBrowserSettings
              ? getBrowserPaneCombinedSearchEntries()
              : getRemoteBrowserPaneSearchEntries(),
            group: 'workflows'
          }
        ]
      : [])
  ]
}
