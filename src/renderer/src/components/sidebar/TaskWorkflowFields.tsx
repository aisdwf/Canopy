import { useState } from 'react'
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
  open
}: {
  draft: WorkflowDraft
  onChange: (next: WorkflowDraft) => void
  disabled?: boolean
  git: boolean
  creation?: boolean
  open?: boolean
}) {
  const mounted = useMountedRef()
  const [value, setValue] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const { policy, enabled, issues } = draft
  const available = features.filter((item) => item !== 'pr' || git)
  const blocked = disabled || loading
  async function attach(input: string) {
    setLoading(true)
    setError('')
    onChange({ ...draft, pending: true })
    try {
      const result = await window.api.giteaBoard.issue({ issue: input })
      if (!mounted.current) {
        return
      }
      const item = issueAttachment(result)
      setValue('')
      onChange({
        ...draft,
        issues: [...issues.filter((old) => old.url !== item.url), item],
        pending: false
      })
    } catch (reason) {
      if (!mounted.current) {
        return
      }
      setError(errorMessage(reason))
      onChange({ ...draft, pending: !!value.trim() })
    } finally {
      setLoading(false)
    }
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
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="解除挂载"
                onClick={() => {
                  setError('')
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
          placeholder="Gitea Issue 链接或 owner/repo#123"
          aria-invalid={!!error}
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            setError('')
            onChange({ ...draft, pending: !!event.target.value.trim() })
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.stopPropagation()
              if (value.trim()) {
                void attach(value)
              }
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!value.trim() || blocked}
          onClick={() => void attach(value)}
        >
          {loading && <Loader2 className="size-4 animate-spin" />}挂载
        </Button>
      </div>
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
