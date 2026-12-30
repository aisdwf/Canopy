import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { harnessTools, workflowTools, type SessionTool } from '../../../../../shared/harness'
import { NativeChatPermissionModePicker } from '../../native-chat/session/options/controls/NativeChatPermissionModePicker'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import {
  HARNESS_PERMISSION_MODES,
  type HarnessPermissionMode
} from '../../../../../shared/harness-history'
import { allowedAgentPermission } from '../../../../../shared/agent-launch/permissions/agent-full-access-policy'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useHarnessConfig } from './use-harness-config'

export function ToolSettings(): React.JSX.Element {
  const t = useTranslate()
  const savedSvnPath = useAppStoreKey('settings', (settings) => settings?.svnPath ?? '')
  const [svnPathDraft, setSvnPathDraft] = useState<string>()
  const svnPath = svnPathDraft ?? savedSvnPath
  const { saved, setSaved, error, setError } = useHarnessConfig()
  const [draft, setDraft] = useState<SessionTool[]>()
  const [permission, setPermission] = useState<HarnessPermissionMode>()
  const [saving, setSaving] = useState(false)
  const tools = draft ?? saved?.tools ?? []
  const legacy = saved?.models.filter((model) => model.tools)
  async function save(): Promise<void> {
    if (!saved || saving) {
      return
    }
    setSaving(true)
    setError('')
    try {
      const models =
        draft || !permission
          ? saved.models.map(({ tools: _previous, ...model }) => model)
          : saved.models
      setSaved(
        await window.api.harness.save({
          ...saved,
          models,
          tools,
          defaultPermission: permission ?? saved.defaultPermission
        })
      )
      setPermission(undefined)
      setDraft(undefined)
      toast.success(t('myHarness.toolsSaved', 'Tool settings saved'))
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }
  function toggle(tool: SessionTool): React.JSX.Element {
    return (
      <label key={tool} className="flex items-center gap-2 font-mono text-xs">
        <Checkbox
          checked={tools.includes(tool)}
          onCheckedChange={(checked) =>
            setDraft(checked ? [...tools, tool] : tools.filter((name) => name !== tool))
          }
        />
        {tool}
      </label>
    )
  }
  return (
    <fieldset disabled={saving} className="@container/settings-section min-w-0 space-y-4 text-sm">
      {saved && (
        <>
          <SettingsGroup
            title={t('myHarness.tools', 'Workspace tools')}
            description={t(
              'myHarness.policy',
              'Use the permissions menu in each chat to choose which actions require approval. The selected model receives tool results and, when read is enabled, project instructions from AGENTS.md or AGENT.md.'
            )}
          >
            <SettingsRow
              label={t('settings.chat.permissionsTitle', 'Permissions for new chats')}
              control={
                <NativeChatPermissionModePicker
                  agent="harness"
                  appearance="form"
                  disabled={saving}
                  modes={HARNESS_PERMISSION_MODES.filter(
                    (mode) => allowedAgentPermission(mode) === mode
                  )}
                  current={allowedAgentPermission(permission ?? saved.defaultPermission ?? 'ask')}
                  onSelect={(mode) => {
                    if (mode !== 'accept-edits') {
                      setPermission(mode)
                    }
                  }}
                />
              }
            />
            <div className="flex flex-wrap gap-4 py-4">{harnessTools.map(toggle)}</div>
          </SettingsGroup>
          <SettingsGroup
            title={t('myHarness.versionControl', 'Version control')}
            description={t(
              'myHarness.svnHint',
              'SVN requires a local working copy and read access. Changes also require write access.'
            )}
          >
            <div className="space-y-3 py-4">
              {toggle('svn')}
              <div className="space-y-1.5">
                <label htmlFor="svn-executable-path" className="text-xs font-medium">
                  {t('svn.executablePath', 'SVN executable path (optional)')}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    id="svn-executable-path"
                    variant="code"
                    className="min-w-0 flex-1 basis-64"
                    placeholder={t(
                      'svn.executablePathPlaceholder',
                      'Leave blank to check PATH, then bundled svn'
                    )}
                    value={svnPath}
                    onChange={(event) => setSvnPathDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && svnPathDraft !== undefined) {
                        const next = svnPathDraft.trim()
                        appStoreActions.updateSettings({ svnPath: next })
                        setSvnPathDraft(undefined)
                        toast.success(t('svn.executablePathSaved', 'SVN path saved'))
                      }
                    }}
                  />
                  {svnPathDraft !== undefined && svnPathDraft !== savedSvnPath && (
                    <Button
                      size="sm"
                      onClick={() => {
                        appStoreActions.updateSettings({ svnPath: svnPathDraft.trim() })
                        setSvnPathDraft(undefined)
                        toast.success(t('svn.executablePathSaved', 'SVN path saved'))
                      }}
                    >
                      {t('myHarness.save', 'Save')}
                    </Button>
                  )}
                  {savedSvnPath && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        appStoreActions.updateSettings({ svnPath: '' })
                        setSvnPathDraft(undefined)
                      }}
                    >
                      {t('svn.executablePathClear', 'Reset')}
                    </Button>
                  )}
                </div>
                <p className="text-settings-detail text-muted-foreground">
                  {t(
                    'svn.executablePathHint',
                    'Lookup order: custom path, system PATH, then bundled svn (when included).'
                  )}
                </p>
              </div>
            </div>
          </SettingsGroup>
          <SettingsGroup
            title={t('myHarness.workflowTools', 'Workflow tools')}
            description={t(
              'myHarness.workflowHint',
              'Available when the workspace workflow enables the corresponding stage, issue or pull request action.'
            )}
          >
            <div className="flex flex-wrap gap-4 py-4">{workflowTools.map(toggle)}</div>
          </SettingsGroup>
          {(draft || !permission) && !!legacy?.length && (
            <p className="text-settings-detail text-muted-foreground wrap-anywhere">
              {t(
                'myHarness.legacyTools',
                'Saving will replace individual tool selections for {{models}}.',
                { models: legacy.map((item) => item.displayName || item.model).join(', ') }
              )}
            </p>
          )}
          {(draft || permission || !!legacy?.length) && (
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => void save()}>
                {!draft && permission
                  ? t('myHarness.save', 'Save')
                  : t('myHarness.saveTools', 'Apply to all models')}
              </Button>
              {(draft || permission) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDraft(undefined)
                    setPermission(undefined)
                  }}
                >
                  {t('myHarness.cancel', 'Cancel')}
                </Button>
              )}
            </div>
          )}
        </>
      )}
      {!saved && !error && (
        <DelayedLoadingStatus label={t('myHarness.toolsLoading', 'Loading tools…')} />
      )}
      {saving && <DelayedLoadingStatus label={t('myHarness.toolsSaving', 'Saving tools…')} />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}
