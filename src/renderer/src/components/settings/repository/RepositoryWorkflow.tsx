import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem
} from '@/components/ui/select'
import {
  workflowDraft,
  saveRepoWorkflow,
  features,
  type Feature
} from '@/lib/workspace/task-workflow'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { SettingsRow } from '../form-controls/SettingsFormControls'

const labels: Record<Feature, string> = {
  prompt: '工作流说明',
  stage: '更新任务阶段',
  issue: '修改 Gitea Issue',
  pr: '推送与创建 PR'
}
export function RepositoryWorkflow({ repo, hostId }: { repo: Repo; hostId: ExecutionHostId }) {
  const [draft, setDraft] = useState(() => workflowDraft({ repoId: repo.id, hostId }))
  const { policy } = draft
  const update = (next: Partial<typeof policy>) =>
    setDraft({ ...draft, policy: { ...policy, ...next } })
  const [error, setError] = useState('')
  function save() {
    try {
      saveRepoWorkflow(draft)
      setDraft(workflowDraft({ repoId: repo.id, hostId }))
      setError('')
      toast.success('仓库工作流已保存')
    } catch (reason) {
      setError(String(reason))
    }
  }
  return (
    <div className="space-y-2 text-sm">
      <h3 className="font-semibold">Finch 工作流</h3>
      <p className="text-settings-detail text-muted-foreground">
        默认值适用于继承仓库设置的任务。关闭后，已有任务也无法启用该能力。
      </p>
      {features.map((feature) => (
        <SettingsRow
          key={feature}
          label={labels[feature]}
          control={
            <Select
              value={
                !policy.allowed.includes(feature)
                  ? 'off'
                  : policy.defaults.includes(feature)
                    ? 'default'
                    : 'optional'
              }
              onValueChange={(value) => {
                const allowed = policy.allowed.filter((item) => item !== feature)
                const defaults = policy.defaults.filter((item) => item !== feature)
                if (value !== 'off') {
                  allowed.push(feature)
                }
                if (value === 'default') {
                  defaults.push(feature)
                }
                update({ allowed, defaults })
              }}
            >
              <SelectTrigger aria-label={labels[feature]}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">关闭</SelectItem>
                <SelectItem value="optional">按任务开启</SelectItem>
                <SelectItem value="default">默认开启</SelectItem>
              </SelectContent>
            </Select>
          }
        />
      ))}
      {policy.allowed.includes('pr') && repo.kind !== 'folder' && (
        <div className="flex gap-2">
          {(['test', 'main'] as const).map((key) => (
            <label key={key} className="min-w-0 flex-1">
              {key === 'test' ? '提测分支' : '正式分支'}
              <Input value={policy[key]} onChange={(e) => update({ [key]: e.target.value })} />
            </label>
          ))}
        </div>
      )}
      {policy.allowed.includes('prompt') && (
        <Textarea
          aria-label="仓库补充提示词"
          placeholder="仓库补充提示词（可选）"
          value={policy.instructions}
          onChange={(e) => update({ instructions: e.target.value })}
        />
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {draft.policy !== draft.original && (
        <Button size="sm" type="button" onClick={save}>
          保存工作流
        </Button>
      )}
    </div>
  )
}
