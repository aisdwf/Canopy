import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { ComputerUsePane } from '../computer-use/ComputerUsePane'
import { OrchestrationPane } from '../orchestration/OrchestrationPane'
import { SettingsSection } from '../section-layout/SettingsSection'
import { McpServersSettings } from '../mcp-servers/McpServersSettings'
import { SettingsHostScopeUnavailableNotice } from '../host-scope/SettingsHostScopePicker'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsRenderContext } from './settings-render-context'

export function renderMcpServersSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  const unavailablePage = !model.settingsHostScope.available ? model.mcpServerSubPage : null
  return (
    <SettingsSection
      id="mcp-servers"
      title={unavailablePage?.title ?? t('settings.mcpServers.title', 'MCP servers')}
      back={
        unavailablePage
          ? {
              label: t('settings.mcpServers.backToList', 'Back to MCP servers'),
              onBack: () => model.setMcpServerSubPage(null)
            }
          : undefined
      }
      description={t(
        'settings.mcpServers.description',
        'Servers your agents can use. Changes apply to new sessions.'
      )}
      searchEntries={navigation.getSectionSearchEntries('mcp-servers')}
      // A server's page draws its own header: its logo, name and address.
      hideHeader={model.settingsHostScope.available && model.mcpServerSubPage !== null}
    >
      {!view.isSectionMounted('mcp-servers') ? null : !model.settingsHostScope.available ? (
        <SettingsHostScopeUnavailableNotice />
      ) : (
        <McpServersSettings
          key={runtimeTargetEnvironmentId(model.settingsHostScope.target) ?? 'local'}
          target={model.settingsHostScope.target}
          subPage={model.mcpServerSubPage}
          onSubPage={model.setMcpServerSubPage}
          onOpenServer={(page) => {
            model.setActiveSectionId('mcp-servers')
            model.setMcpServerSubPage(page)
            model.setSettingsSearchQuery('')
            context.interactions.contentScrollRef.current?.scrollTo({ top: 0 })
          }}
        />
      )}
    </SettingsSection>
  )
}

export function renderOrchestrationSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element {
  const { model, navigation, view } = context
  return (
    <SettingsSection
      id="orchestration"
      title={t('auto.components.settings.Settings.00c3a7950d', 'Orchestration')}
      description={t(
        'auto.components.settings.Settings.475980f53d',
        'Coordinate multiple coding agents through Orca.'
      )}
      searchEntries={navigation.getSectionSearchEntries('orchestration')}
    >
      {view.isSectionMounted('orchestration') ? (
        <OrchestrationPane
          hostScope={model.settingsHostScope}
          settings={model.settings}
          updateSettings={model.updateSettings}
        />
      ) : null}
    </SettingsSection>
  )
}

export function renderDesktopCapabilitySettingsSections(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  return model.showDesktopOnlySettings ? (
    <SettingsSection
      id="computer-use"
      title={t('auto.components.settings.Settings.3f3e11cb5d', 'Computer use')}
      description={t(
        'auto.components.settings.Settings.7118953f14',
        'Enable agents to control any app on your computer.'
      )}
      searchEntries={navigation.getSectionSearchEntries('computer-use')}
    >
      {view.isSectionMounted('computer-use') ? <ComputerUsePane /> : null}
    </SettingsSection>
  ) : null
}
