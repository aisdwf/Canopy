import { runWithFinally } from '@/lib/run-with-finally'
import { useState } from 'react'
import { z } from 'zod'
import { useMountedRef } from '@/hooks/useMountedRef'
import { Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Input } from '@/components/ui/input'

import type { Worktree, WorkspaceAttachment } from '../../../../shared/worktree/types'
import {
  features,
  saveWorkflow,
  workflowDraft,
  validateWorkflow,
  type Feature,
  type WorkflowDraft
} from '@/lib/workspace/task-workflow'
import { isWorkflowIssue, issueAttachment } from '../../../../shared/source-control/gitea-workflow'
import { errorMessage } from '../../../../shared/errors/error-message'

const searchResult = z.object({
  issues: z.array(
    z.object({ repo: z.string(), number: z.number(), title: z.string(), url: z.string() })
  )
})

const names: Record<Feature, string> = {
  prompt: '工作流提示词',
  stage: '更新开发阶段',
  issue: '修改 Gitea Issue',
  pr: '推送与准备 PR'
}
function toggle(list: Feature[], item: Feature) {
  return list.includes(item) ? list.filter((entry) => entry !== item) : [...list, item]
}
export function useTaskWorkflowDraft(
  worktree: Worktree | null | undefined,
  items: WorkspaceAttachment[],
  setItems: (next: WorkspaceAttachment[]) => void
) {
  const [draft, setDraft] = useState<WorkflowDraft>()
  const workflow = worktree ? (draft ?? workflowDraft(worktree, items)) : undefined
  const otherItems = workflow ? items.filter((item) => !isWorkflowIssue(item)) : items
  function change(next: WorkflowDraft) {
    setDraft(next)
    setItems([...otherItems, ...next.issues])
  }
  function persist() {
    if (worktree && draft) {
      try {
        saveWorkflow(worktree, draft)
      } catch (error) {
        return errorMessage(error)
      }
    }
    return null
  }
  return {
    workflow,
    change,
    otherItems,
    persist,
    validationError: draft && validateWorkflow(draft)
  }
}

export function TaskWorkflowFields({
  draft,
  onChange,
  disabled,
  git,
  creation,
  namingSource,
  onNamingSourceChange,
  open
}: {
  draft: WorkflowDraft
  onChange: (next: WorkflowDraft) => void
  disabled?: boolean
  git: boolean
  creation?: boolean
  namingSource?: string
  onNamingSourceChange?: (url: string) => void
  open?: boolean
}) {
  const mounted = useMountedRef()
  const [value, setValue] = useState('')
  const [matches, setMatches] = useState<z.infer<typeof searchResult>['issues']>([])
  const [replacing, setReplacing] = useState<WorkspaceAttachment>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { policy, enabled, issues } = draft
  const available = features.filter((item) => item !== 'pr' || git)
  const blocked = disabled || loading
  const direct = /^https?:\/\//i.test(value.trim()) || /^\S+\/\S+#\d+$/.test(value.trim())
  async function attach(input?: string) {
    setLoading(true)
    setError('')
    onChange({ ...draft, pending: true })
    await runWithFinally(
      async () => {
        try {
          const api = window.api.giteaBoard
          if (!input && !direct) {
            const { version } = await api.account()
            const query = value.trim()
            const args = /^#?\d+$/.test(query)
              ? { number: Number(query.replace('#', '')) }
              : { query }
            const result = await api.finch(version, { action: 'search_issues', args })
            if (!mounted.current) {
              return
            }
            const rows = searchResult.parse(result.data).issues
            setMatches(rows)
            setError(rows.length ? '' : '未找到匹配的 Issue')
            return
          }
          const { issue: result } = await api.preview(input ?? value.trim())
          if (!mounted.current) {
            return
          }
          const item = issueAttachment(result)
          if (issues.some((old) => old.url?.toLowerCase() === item.url?.toLowerCase())) {
            setError('已关联此 Issue')
            return
          }
          setValue('')
          setMatches([])
          setReplacing(undefined)
          if (replacing && replacing.url === namingSource && item.url) {
            onNamingSourceChange?.(item.url)
          }
          onChange({
            ...draft,
            issues: replacing
              ? issues.map((old) => (old === replacing ? item : old))
              : [...issues, item],
            pending: false
          })
        } catch (reason) {
          if (!mounted.current) {
            return
          }
          setError(errorMessage(reason))
          onChange({ ...draft, pending: !!value.trim() })
        }
      },
      () => {
        setLoading(false)
      }
    )
  }
  const issueField = (
    <fieldset className="min-w-0 space-y-1 text-xs" disabled={blocked}>
      {creation && <legend className="mb-1 font-medium text-muted-foreground">Gitea Issue</legend>}
      {issues.map((issue) => (
        <div key={issue.url}>
          <div className="space-y-1">
            <div className="flex min-w-0 items-center gap-1">
              <span className="min-w-0 flex-1 truncate" title={issue.url}>
                {issue.identifier} · {issue.title}
              </span>
              {namingSource && issue.url && issues.length > 1 && (
                <Button
                  type="button"
                  size="xs"
                  variant={namingSource === issue.url ? 'secondary' : 'ghost'}
                  aria-pressed={namingSource === issue.url}
                  onClick={() => issue.url && onNamingSourceChange?.(issue.url)}
                >
                  {namingSource === issue.url ? '命名来源' : '用于命名'}
                </Button>
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setReplacing(replacing === issue ? undefined : issue)
                  setError('')
                }}
              >
                {replacing === issue ? '取消更换' : '更换'}
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="解除挂载"
                onClick={() => {
                  setError('')
                  if (replacing === issue) {
                    setReplacing(undefined)
                  }
                  onChange({ ...draft, issues: issues.filter((item) => item !== issue) })
                }}
              >
                <X className="size-4" />
              </Button>
            </div>
          </div>
        </div>
      ))}
      <div className="flex items-center gap-2">
        <Input
          aria-label="Gitea Issue"
          className="min-w-0 flex-1"
          placeholder={
            replacing
              ? `更换 ${replacing.identifier}`
              : '搜索标题、#编号，或粘贴链接、owner/repo#123'
          }
          aria-invalid={!!error}
          value={value}
          onChange={(event) => {
            setMatches([])
            setValue(event.target.value)
            setError('')
            onChange({ ...draft, pending: !!event.target.value.trim() })
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.stopPropagation()
              if (value.trim()) {
                void attach()
              }
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!value.trim() || blocked}
          onClick={() => void attach()}
        >
          {loading && <Loader2 className="size-4 animate-spin" />}
          {direct ? (replacing ? '更换' : '关联') : '搜索'}
        </Button>
      </div>
      {matches.length > 0 && (
        <div className="scrollbar-sleek max-h-40 overflow-y-auto">
          {matches.map((item) => (
            <Button
              type="button"
              key={item.url}
              variant="ghost"
              size="sm"
              className="w-full justify-start"
              onClick={() => void attach(item.url)}
            >
              <span className="truncate">
                {item.repo}#{item.number} · {item.title}
              </span>
            </Button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
  if (creation) {
    return issueField
  }
  return (
    <details open={open} className="min-w-0 text-xs">
      <summary className="cursor-pointer font-medium">
        任务工作流 · 已关联 {issues.length} 个 Issue
      </summary>
      <fieldset className="mt-3 space-y-3" disabled={blocked}>
        {issueField}
        <p className="text-muted-foreground">
          任务权限受仓库设置与 Finch 工具限制。绑定仅提供上下文。
        </p>
        {available
          .filter((item) => policy.allowed.includes(item))
          .map((item) => (
            <label key={item} className="flex items-center justify-between gap-2">
              {names[item]}
              <Switch
                checked={enabled.includes(item)}
                onCheckedChange={() => onChange({ ...draft, enabled: toggle(enabled, item) })}
              />
            </label>
          ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => onChange({ ...draft, enabled: policy.defaults })}
        >
          恢复仓库默认
        </Button>
      </fieldset>
    </details>
  )
}
