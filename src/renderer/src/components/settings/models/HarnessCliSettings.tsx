import { useEffect, useState } from 'react'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getRuntimeEnvironmentRevision } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import {
  mutateHostAgentLaunchSettings,
  readHostAgentLaunchSettings
} from '@/runtime/agent-launch-settings/agent-launch-settings-transport'
import {
  DEFAULT_HARNESSES,
  configuredHarnesses
} from '../../../../../shared/agent-launch/catalog/harness-agents'
import {
  isTuiAgent,
  TUI_AGENT_CONFIG
} from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { listedAgentIds } from '../../../../../shared/agent-launch/picker/agent-launch-picker-listing'
import type { TuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent'
import {
  agentLaunchSettingsMutationUpdates,
  type AgentLaunchSettings
} from '../../../../../shared/agent-launch/choices/agent-launch-settings'
import { structuredAgentCommandPlan } from '../../../../../shared/agent-launch/startup/tui-agent-launch-command-override'
import { SettingsSearchableSelect } from '../form-controls/SettingsSearchableSelect'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import {
  SettingsHostScopePicker,
  SettingsHostScopeUnavailableNotice,
  shouldShowSettingsHostScopePicker
} from '../host-scope/SettingsHostScopePicker'
import type { LoadedSettingsStoreModel } from '../page/settings-render-context'

type HostModel = Pick<
  LoadedSettingsStoreModel,
  'settingsHostScope' | 'runtimeEnvironments' | 'setSettingsHostChoice'
>

export function HarnessCliSettings({ model }: { model: HostModel }) {
  const t = useTranslate()
  const { settingsHostScope: scope, runtimeEnvironments, setSettingsHostChoice } = model
  const environmentId = scope.target.kind === 'environment' ? scope.target.environmentId : undefined
  return (
    <SettingsGroup
      title={t('myHarness.cliTitle', 'Agent CLI commands')}
      description={t(
        'myHarness.cliHint',
        'Select another agent and save its CLI command to add it on this host. Bots also require native chat support.'
      )}
      action={
        shouldShowSettingsHostScopePicker(scope, runtimeEnvironments) && (
          <SettingsHostScopePicker
            scope={scope}
            environments={runtimeEnvironments}
            onChoose={setSettingsHostChoice}
          />
        )
      }
      wrapAction
    >
      {scope.available ? (
        <CommandEditor key={environmentId} environmentId={environmentId} />
      ) : (
        <SettingsHostScopeUnavailableNotice />
      )}
    </SettingsGroup>
  )
}

function CommandEditor({ environmentId }: { environmentId?: string }) {
  const t = useTranslate()
  const local = useAppStoreKey('settings', (settings) => settings?.agentCmdOverrides)
  const [owner] = useState(() =>
    environmentId
      ? { environmentId, pairingRevision: getRuntimeEnvironmentRevision(environmentId) }
      : null
  )
  const [remote, setRemote] = useState<AgentLaunchSettings | null>()
  const [agent, setAgent] = useState<TuiAgent>('claude')
  const [draft, setDraft] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!owner) {
      return
    }
    const controller = new AbortController()
    void readHostAgentLaunchSettings(owner, controller.signal).then(
      (settings) => {
        if (!controller.signal.aborted) {
          setRemote(settings)
        }
      },
      () => {
        if (!controller.signal.aborted) {
          setRemote(null)
        }
      }
    )
    return () => controller.abort()
  }, [owner])
  if (owner && !remote) {
    return (
      <p className="py-4 text-sm text-muted-foreground">
        {remote === null
          ? t('myHarness.cliUnavailable', 'Couldn’t load CLI commands on this host.')
          : t('myHarness.cliLoading', 'Loading CLI commands…')}
      </p>
    )
  }
  const commands = owner ? remote?.agentCmdOverrides : local
  const saved = commands?.[agent] ?? ''
  const value = draft ?? saved
  const configured = configuredHarnesses(commands)
  const listed = new Set([...DEFAULT_HARNESSES, ...configured])
  const option = (id: TuiAgent) => ({
    value: id,
    label: getAgentLabel(id),
    keywords: [id, TUI_AGENT_CONFIG[id].detectCmd]
  })
  async function save(command: string) {
    const platform = getRendererAppPlatform()
    if (command && !structuredAgentCommandPlan(command, owner ? undefined : platform)) {
      setError(
        t(
          'myHarness.cliInvalid',
          'Enter an executable and optional arguments without shell operators.'
        )
      )
      return
    }
    setSaving(true)
    setError('')
    const mutation = { type: 'command' as const, agent, value: command }
    try {
      if (owner) {
        setRemote(await mutateHostAgentLaunchSettings(owner, mutation))
      } else {
        await appStoreActions.updateSettingsOrThrow(
          agentLaunchSettingsMutationUpdates({ agentCmdOverrides: commands }, mutation, platform)
        )
      }
      setDraft(undefined)
    } catch {
      setError(t('myHarness.cliFailed', 'Couldn’t save the CLI command.'))
    }
    setSaving(false)
  }
  return (
    <fieldset disabled={saving} className="space-y-2 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <SettingsSearchableSelect
          ariaLabel={t('myHarness.cliAgent', 'CLI agent')}
          searchPlaceholder={t('myHarness.cliSearch', 'Search agents')}
          value={agent}
          disabled={saving}
          groups={[
            { key: 'listed', options: [...listed].map(option) },
            {
              key: 'others',
              heading: t('myHarness.cliOther', 'Other agents'),
              options: listedAgentIds({ detected: Object.keys(TUI_AGENT_CONFIG) })
                .filter((id) => !listed.has(id))
                .map(option)
            }
          ]}
          onValueChange={(id) => {
            if (isTuiAgent(id)) {
              setAgent(id)
              setDraft(undefined)
              setError('')
            }
          }}
        />
        <Input
          variant="code"
          className="min-w-40 flex-1"
          aria-label={t('myHarness.cliCommand', 'CLI command')}
          placeholder={TUI_AGENT_CONFIG[agent].detectCmd}
          value={value}
          onChange={(event) => {
            setDraft(event.target.value)
            setError('')
          }}
        />
        <Button
          size="sm"
          disabled={!value.trim() || value.trim() === saved}
          onClick={() => void save(value.trim())}
        >
          {t('myHarness.save', 'Save')}
        </Button>
        {saved && (
          <Button variant="outline" size="sm" onClick={() => void save('')}>
            {t('myHarness.cliReset', 'Clear override')}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}
