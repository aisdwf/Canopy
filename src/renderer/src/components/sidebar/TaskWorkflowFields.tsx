import { useEffect, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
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
  issue: '读写 Issue',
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
    setItems(next.issue ? [...otherItems, next.issue] : otherItems)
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
  const [labels, setLabels] = useState<string[]>([])
  const [expanded, setExpanded] = useState(open ?? false)
  const { policy, enabled, issue } = draft
  useEffect(() => {
    if ((!creation && !expanded) || !issue?.url || labels.length || loading) {
      return
    }
    let active = true
    void window.api.giteaBoard
      .issue({ issue: issue.url })
      .then((result) => {
        if (active) {
          setLabels([result.state, ...result.labels])
        }
      })
      .catch((reason) => {
        if (active) {
          setError(errorMessage(reason))
        }
      })
    return () => {
      active = false
    }
  }, [creation, expanded, issue?.url, labels.length, loading])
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
      setLabels([result.state, ...result.labels])
      setValue('')
      onChange({ ...draft, issue: issueAttachment(result), pending: false })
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
      {issue ? (
        <div className="space-y-1">
          <div className="flex min-w-0 items-center gap-1">
            <span className="min-w-0 flex-1 truncate" title={issue.url}>
              {issue.identifier} · {issue.title}
            </span>
            <Button
              size="xs"
              variant="ghost"
              type="button"
              onClick={() => void attach(issue.url ?? '')}
            >
              刷新标签
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="解除挂载"
              onClick={() => {
                setError('')
                setLabels([])
                onChange({ ...draft, issue: undefined })
              }}
            >
              <X className="size-4" />
            </Button>
          </div>
          {labels.length > 0 && (
            <p className="break-words text-muted-foreground">{labels.join(' · ')}</p>
          )}
        </div>
      ) : (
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
      )}
      {error && (
        <p role="alert" className="break-words text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
  const settings = (
    <details
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      className="min-w-0 text-xs"
    >
      <summary className="cursor-pointer truncate font-medium">
        任务工作流{!creation && issue ? ` · ${issue.identifier}` : ''}
      </summary>
      <fieldset className="mt-3 min-w-0 space-y-3" disabled={blocked}>
        {!creation && issueField}
        <div className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-x-4 gap-y-2">
          <span>Finch</span>
          <span>仓库允许</span>
          <span>新建默认</span>
          <span>当前任务</span>
          {available.map((item) => {
            const allowed = policy.allowed.includes(item)
            return (
              <div key={item} className="contents">
                <span>{names[item]}</span>
                <Checkbox
                  className="justify-self-center"
                  aria-label={`仓库允许${names[item]}`}
                  checked={allowed}
                  disabled={blocked}
                  onCheckedChange={() =>
                    onChange({
                      ...draft,
                      policy: {
                        ...policy,
                        allowed: toggle(policy.allowed, item),
                        defaults: policy.defaults.filter((entry) => entry !== item)
                      },
                      enabled: allowed
                        ? enabled.filter((entry) => entry !== item)
                        : [...enabled, item]
                    })
                  }
                />
                <Checkbox
                  className="justify-self-center"
                  aria-label={`新建默认${names[item]}`}
                  checked={policy.defaults.includes(item)}
                  disabled={!allowed || blocked}
                  onCheckedChange={() =>
                    onChange({
                      ...draft,
                      policy: { ...policy, defaults: toggle(policy.defaults, item) }
                    })
                  }
                />
                <Checkbox
                  className="justify-self-center"
                  aria-label={`当前任务${names[item]}`}
                  checked={enabled.includes(item)}
                  disabled={!allowed || blocked}
                  onCheckedChange={() => onChange({ ...draft, enabled: toggle(enabled, item) })}
                />
              </div>
            )
          })}
        </div>
        {git && policy.allowed.includes('pr') && (
          <div className="flex gap-2">
            <label className="min-w-0 flex-1">
              仓库提测分支
              <Input
                value={policy.test}
                onChange={(event) =>
                  onChange({ ...draft, policy: { ...policy, test: event.target.value } })
                }
              />
            </label>
            <label className="min-w-0 flex-1">
              仓库正式分支
              <Input
                value={policy.main}
                onChange={(event) =>
                  onChange({ ...draft, policy: { ...policy, main: event.target.value } })
                }
              />
            </label>
          </div>
        )}
        {policy.allowed.includes('prompt') && (
          <Textarea
            aria-label="仓库补充提示词"
            placeholder="仓库补充提示词（可选）"
            value={policy.instructions}
            onChange={(event) =>
              onChange({ ...draft, policy: { ...policy, instructions: event.target.value } })
            }
          />
        )}
      </fieldset>
    </details>
  )
  return (
    <>
      {creation && issueField}
      {settings}
    </>
  )
}
