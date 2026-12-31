import { runWithFinally } from '@/lib/run-with-finally'
import { useCallback, useEffect, useRef, useState } from 'react'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { WorkspaceAttachment } from '../../../../../shared/worktree/types'
import {
  issuePrefix,
  suggestedSummary,
  summarySlug,
  worktreeTypes
} from '../../task-page/gitea/issue-worktree-name'

export function useTaskName({
  enabled,
  name,
  onChange,
  disabled,
  initialName,
  initialSource,
  issues
}: {
  enabled: boolean
  name: string
  onChange: (value: string) => void
  disabled: boolean
  initialName?: string
  initialSource?: string
  issues: WorkspaceAttachment[]
}) {
  const [category, setCategory] = useState(() => {
    const [type, leaf] = initialName?.split('/') ?? []
    return leaf && worktreeTypes.includes(type) ? type : 'feature'
  })
  const [sourceUrl, setSourceUrl] = useState(initialSource)
  const [edited, setEdited] = useState(false)
  const resetName = useCallback(() => {
    setSourceUrl(undefined)
    setEdited(false)
  }, [])
  const source = issues.find((item) => item.url === sourceUrl) ?? issues[0]
  const prefix = source ? issuePrefix(source) : ''
  let summary = name
  if (!edited) {
    const [type, leaf] = name.split('/')
    if (leaf && worktreeTypes.includes(type)) {
      summary = leaf
    }
    if (prefix && summary.startsWith(prefix)) {
      summary = summary.slice(prefix.length)
    }
    if (!summary) {
      summary = suggestedSummary(source?.title ?? '')
    }
  }
  const [type, ...rest] = summary.trim().split('/')
  const normalized = summarySlug(
    rest.length && worktreeTypes.includes(type) ? rest.join('-') : summary
  )
  const slug =
    prefix && normalized.startsWith(prefix) ? normalized.slice(prefix.length) : normalized
  const taskName = enabled && slug ? `${category}/${prefix}${slug}` : undefined
  const field = enabled
    ? {
        category,
        onCategory: setCategory,
        summary,
        path: taskName ?? '',
        issue: source,
        onSummary: (value: string) => {
          setEdited(true)
          onChange(value)
        },
        disabled
      }
    : undefined
  return { taskName, field, source, setSourceUrl, resetName }
}

export function TaskNameField({
  inputId,
  inputRef,
  category,
  onCategory,
  summary,
  onSummary,
  path,
  issue,
  disabled,
  onEnter
}: {
  inputId: string
  inputRef?: React.RefObject<HTMLInputElement | null>
  category: string
  onCategory: (value: string) => void
  summary: string
  onSummary: (value: string) => void
  path: string
  issue?: WorkspaceAttachment
  disabled: boolean
  onEnter: () => void
}) {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<string | null>(null)
  useEffect(
    () => () => {
      if (pending.current) {
        void window.api.harness.cancel(pending.current)
        pending.current = null
      }
    },
    []
  )

  async function generate(url: string) {
    const requestId = createNonSecureContextUuid()
    pending.current = requestId
    setBusy(true)
    setError('')
    function reportFailure() {
      if (pending.current === requestId) {
        setError('Finch 未能生成摘要，请手动填写或重试。')
      }
    }
    await runWithFinally(
      async () => {
        try {
          const config = await window.api.harness.load()
          const model = config.models[0]
          if (!model) {
            reportFailure()
            return
          }
          const { issue: detail } = await window.api.giteaBoard.preview(url)
          if (pending.current !== requestId) {
            return
          }
          const reply = await window.api.harness.complete({
            requestId,
            revision: config.revision,
            modelId: model.id,
            workspace: '',
            localWorkspace: false,
            summarizeTitle: 'worktree',
            thinking: 'nothink',
            messages: [{ role: 'user', content: `${detail.title}\n${detail.body.slice(0, 2000)}` }]
          })
          const value = reply.content?.trim().toLowerCase()
          if (!value || value.length > 64 || !/^[a-z][a-z0-9]*(-[a-z0-9]+){1,5}$/.test(value)) {
            reportFailure()
            return
          }
          if (pending.current === requestId) {
            onSummary(value)
          }
        } catch {
          reportFailure()
        }
      },
      () => {
        if (pending.current === requestId) {
          pending.current = null
          setBusy(false)
        }
      }
    )
  }
  return (
    <>
      <div className="flex items-center gap-2">
        <Select value={category} onValueChange={onCategory} disabled={disabled}>
          <SelectTrigger aria-label="工作树类型" className="font-mono">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {worktreeTypes.map((type) => (
              <SelectItem value={type} key={type}>
                {type}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input
          ref={inputRef}
          data-workspace-name-input="true"
          id={inputId}
          className="min-w-0 flex-1"
          placeholder={issue ? '任务摘要' : t('myHarness.worktreeName', 'Type a name')}
          value={summary}
          disabled={disabled}
          onChange={(event) => {
            if (pending.current) {
              void window.api.harness.cancel(pending.current)
              pending.current = null
              setBusy(false)
            }
            setError('')
            onSummary(event.target.value)
          }}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing &&
              !isScreenSubmitShortcut(event)
            ) {
              event.preventDefault()
              onEnter()
            }
          }}
        />
        {issue?.url && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => issue.url && void generate(issue.url)}
          >
            {busy ? '生成中…' : 'Finch 摘要'}
          </Button>
        )}
      </div>
      {path && (
        <p className="text-xs text-muted-foreground">
          分支与相对目录 <code className="select-text wrap-anywhere">{path}</code>
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  )
}
