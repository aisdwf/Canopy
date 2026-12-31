import { runWithFinally } from '@/lib/run-with-finally'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { harnessTools, workflowTools, type SessionTool } from '../../../../../shared/harness'
import { NativeChatPermissionModePicker } from '../../native-chat/session/options/controls/NativeChatPermissionModePicker'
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
  const [cross, setCross] = useState<boolean>()
  const crossProjectWrites = cross ?? saved?.crossProjectWrites ?? false
  const [saving, setSaving] = useState(false)
  const tools = draft ?? saved?.tools ?? []
  const replacesModelTools =
    draft && harnessTools.some((name) => draft.includes(name) !== saved?.tools.includes(name))
  const legacy = saved?.models.filter((model) => model.tools)
  async function save(): Promise<void> {
    if (!saved || saving) {
      return
    }
    setSaving(true)
    setError('')
    await runWithFinally(
      async () => {
        try {
          const models = replacesModelTools
            ? saved.models.map(({ tools: _previous, ...model }) => model)
            : saved.models
          setSaved(
            await window.api.harness.save({
              ...saved,
              models,
              tools,
              crossProjectWrites,
              defaultPermission: permission ?? saved.defaultPermission
            })
          )
          setDraft(undefined)
          setPermission(undefined)
          setCross(undefined)
          toast.success(t('myHarness.toolsSaved', 'Tool settings saved'))
        } catch (reason) {
          setError(errorMessage(reason))
        }
      },
      () => {
        setSaving(false)
      }
    )
  }
  const descriptions: Partial<Record<SessionTool, [string, string]>> = {
    ls: ['浏览目录', '查看工作区的文件和文件夹'],
    find: ['查找文件', '按名称查找项目文件'],
    grep: ['搜索代码', '按关键字或正则表达式查找内容'],
    read: ['阅读文件与项目说明', '读取文本和项目规范，可用时启用项目组协作'],
    write: ['写入文件', '在工作区创建文件，遵循会话权限'],
    edit: ['编辑文件', '替换指定片段，遵循会话权限'],
    shell: ['执行命令', '在本地工作区运行命令，遵循会话权限'],
    svn: ['使用 SVN', '读取状态与差异，写操作每次审批'],
    set_task_stage: ['更新任务阶段', '切换到调研、修改或手动验证，遵循会话权限'],
    search_issues: ['查找 Issue', '只读 · 优先当前项目组，可搜索账号可见的仓库'],
    get_issue: [
      '阅读 Issue 与附件',
      '只读 · 查看评论、时间线和关联 PR。仅识图模型可按需读取图片。'
    ],
    discuss_issue: ['参与 Issue 讨论', '每次审批 · 发表评论、添加或移除已有标签'],
    update_issue: ['管理 Issue 状态与关联', '每次审批 · 关闭、重开或关联 PR'],
    create_issue: ['创建 Issue', '每次审批 · 确认仓库、标题与正文'],
    commit_and_push: ['提交并推送', '每次审批 · 确认提交文件和推送目标，也可单独推送已有提交'],
    create_pr: ['创建 PR', '每次审批 · 在已有分支之间创建，或复用源分支和目标分支都匹配的开放 PR']
  }
  function toggle(tool: SessionTool) {
    const info = descriptions[tool]
    if (!info) {
      return null
    }
    return (
      <SettingsSwitchRow
        key={tool}
        label={info[0]}
        description={info[1]}
        checked={tools.includes(tool)}
        onChange={(checked) =>
          setDraft(checked ? [...tools, tool] : tools.filter((item) => item !== tool))
        }
      />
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
            {harnessTools.map(toggle)}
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
            description="使用 Issue 看板连接的 Gitea 账号。提交推送、创建 PR 和写入 Issue 在完全访问模式下也需要确认。"
          >
            {workflowTools.map(toggle)}
            <SettingsSwitchRow
              label="允许跨项目写入"
              description="允许向当前项目组之外的仓库申请写入。每次审批会标明跨项目范围。"
              checked={crossProjectWrites}
              onChange={setCross}
            />
            <details className="py-2 text-settings-detail text-muted-foreground">
              <summary className="cursor-pointer">查看审批示例</summary>
              <p className="mt-2">请求关闭 Issue · team/backend #128 登录超时</p>
              <p>开放 → 已关闭 · 发表评论「已在测试环境验证通过」</p>
            </details>
          </SettingsGroup>
          {replacesModelTools && !!legacy?.length && (
            <p className="text-settings-detail text-muted-foreground wrap-anywhere">
              {t(
                'myHarness.legacyTools',
                'Saving will replace individual tool selections for {{models}}.',
                { models: legacy.map((item) => item.displayName || item.model).join(', ') }
              )}
            </p>
          )}
          {(draft || permission || cross !== undefined) && (
            <div className="flex items-center gap-2">
              <Button size="sm" onClick={() => void save()}>
                {!replacesModelTools
                  ? t('myHarness.save', 'Save')
                  : t('myHarness.saveTools', 'Apply to all models')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setDraft(undefined)
                  setPermission(undefined)
                  setCross(undefined)
                }}
              >
                {t('myHarness.cancel', 'Cancel')}
              </Button>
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
