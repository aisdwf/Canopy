import { GitPane } from '../source-control/GitPane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsRenderContext } from './settings-render-context'

export function renderGitSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="git"
      title={t('auto.components.settings.Settings.d09b9d8f00', 'Git & source control')}
      description={t(
        'auto.components.settings.Settings.cfa34f4465',
        'Branch names, comparison base, and change groups.'
      )}
      searchEntries={navigation.getSectionSearchEntries('git')}
    >
      {view.isSectionMounted('git') ? (
        <GitPane
          settings={model.settings}
          updateSettings={model.updateSettings}
          displayedGitUsername={navigation.displayedGitUsername}
          hostScope={model.settingsHostScope}
          settingsSearchQuery={model.settingsSearchQuery}
        />
      ) : null}
    </SettingsSection>
  )
}
