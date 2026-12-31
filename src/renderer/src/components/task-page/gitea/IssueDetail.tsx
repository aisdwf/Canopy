import { runWithFinally } from '@/lib/run-with-finally'
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectTrigger,
  SelectItem,
  SelectContent,
  SelectValue
} from '@/components/ui/select'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { Badge } from '@/components/ui/badge'
import { IssueDiscussion, issueEventLabels } from './IssueDiscussion'
import { IssueLabels } from './IssueLabels'
import { BindExistingWorktree, IssueWorktrees, type useIssueWorktrees } from './IssueWorktrees'
import { IssueLabelMenu } from './IssueLabelMenu'
import type {
  IssueAction,
  WorkflowIssue
} from '../../../../../shared/source-control/gitea-workflow'
import { toast } from 'sonner'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, useIntlLocale, type Translate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GiteaTimeline } from '../../../../../shared/source-control/gitea-board'
import { stages, type Card, type Mark } from './board-model'

export function stageNames(t: Translate) {
  return {
    pending: t('myHarness.board.pending', 'Pending'),
    replied: t('myHarness.board.replied', 'Replied'),
    retesting: t('myHarness.board.retesting', 'Retesting'),
    done: t('myHarness.board.done', 'Done')
  }
}

export function IssueDetail({
  card,
  timeline,
  scope,
  links,
  refresh,
  onSave,
  retry
}: {
  card: Card
  timeline?: GiteaTimeline | null
  scope: string
  links: ReturnType<typeof useIssueWorktrees>
  refresh: (updated?: WorkflowIssue, commented?: boolean) => void
  onSave: (mark: Mark) => void
  retry: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [mark, setMark] = useState(card.mark)
  const { issue } = card
  const names = stageNames(t)
  const stageLabel = t('myHarness.board.stage', 'Board stage')
  const date = (at: number) => new Date(at).toLocaleString(locale)
  const eventLabels = issueEventLabels(t)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'labels' | 'discussion'>()
  const errorMessage = t(
    'myHarness.board.updateError',
    'Could not confirm the update. Check the issue and your permissions before retrying.'
  )
  const open = issue.state === 'open'
  const state = open ? t('myHarness.open', 'Open') : eventLabels.close
  async function submit(change: Omit<IssueAction, 'issue'>) {
    if (busy) {
      return
    }
    setBusy(true)
    setError(undefined)
    await runWithFinally(
      async () => {
        try {
          const updated = await window.api.giteaBoard.issue({ issue: issue.url, ...change }, scope)
          if (change.comment) {
            setComment('')
            toast.success(t('myHarness.board.posted', 'Comment posted'))
          }
          refresh(updated, Boolean(change.comment))
        } catch {
          setError(change.addLabels || change.removeLabel ? 'labels' : 'discussion')
          refresh()
        }
      },
      () => {
        retry()
        setBusy(false)
      }
    )
  }
  return (
    <RailPageScroll className="scrollbar-sleek min-h-0 flex-1 overflow-auto">
      <div className="rail-page-row-gutter mx-auto max-w-6xl space-y-5 py-5 text-sm wrap-anywhere">
        <header className="space-y-3 border-b pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-xs text-muted-foreground">{issue.id}</span>
            <Button
              size="xs"
              variant="outline"
              onClick={(event) => openAppHttpLink(issue.url, { event })}
            >
              <ExternalLink />
              {t('myHarness.board.link', 'Open in Gitea')}
            </Button>
          </div>
          <h2 className="text-xl font-semibold select-text">{issue.title}</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant={open ? 'success' : 'secondary'}>{state}</Badge>
            <span>
              {issue.author} · {date(issue.created)}
            </span>
            <span>
              · {issue.comments} {t('myHarness.board.comments', 'comments')}
            </span>
          </div>
        </header>
        <div className="grid items-start gap-6 @min-[48rem]/rail-page:grid-cols-[minmax(0,1fr)_16rem]">
          <section className="min-w-0 space-y-4">
            <IssueDiscussion issue={issue} timeline={timeline} retry={retry} />
            <form
              className="space-y-3 border-t pt-4"
              onSubmit={(event) => {
                event.preventDefault()
                if (comment.trim()) {
                  void submit({ comment })
                }
              }}
            >
              <label className="block space-y-2 font-medium">
                {t('myHarness.board.writeComment', 'Leave a comment')}
                <Textarea
                  className="min-h-28 font-normal"
                  value={comment}
                  disabled={busy}
                  onChange={(event) => setComment(event.target.value)}
                />
              </label>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {busy && <DelayedLoadingStatus label={t('myHarness.board.saving', 'Saving…')} />}
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void submit({ state: open ? 'closed' : 'open' })}
                >
                  {open
                    ? t('myHarness.board.closeIssue', 'Close issue')
                    : t('myHarness.board.reopenIssue', 'Reopen issue')}
                </Button>
                <Button type="submit" size="sm" disabled={busy || !comment.trim()}>
                  {t('myHarness.board.comment', 'Comment')}
                </Button>
              </div>
              {error === 'discussion' && (
                <p role="alert" className="text-xs text-destructive">
                  {errorMessage}
                </p>
              )}
            </form>
          </section>
          <aside className="min-w-0 space-y-4 text-sm">
            <div className="space-y-1">
              <h3 className="font-semibold">{t('myHarness.board.worktree', 'Worktree')}</h3>
              <div className="flex flex-wrap">
                <IssueWorktrees issue={issue} links={links} />
                <BindExistingWorktree key={issue.url} issue={issue} links={links} />
              </div>
            </div>
            <section className="space-y-2 border-t pt-3">
              <h3 className="font-semibold">{eventLabels.assignees}</h3>
              <p>{issue.assignees.join(', ') || '—'}</p>
            </section>
            <section className="space-y-2 border-t pt-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">{eventLabels.label}</h3>
                <IssueLabelMenu scope={scope} issue={issue} busy={busy} submit={submit} />
              </div>
              <IssueLabels issue={issue} />
              {error === 'labels' && (
                <p role="alert" className="text-xs text-destructive">
                  {errorMessage}
                </p>
              )}
            </section>
            {card.deadline && (
              <section className="space-y-2 border-t pt-3">
                <h3 className="font-semibold">
                  {issue.due
                    ? t('myHarness.board.due', 'Due')
                    : t('myHarness.board.estimated', 'SLA deadline')}
                </h3>
                <p>{date(card.deadline)}</p>
              </section>
            )}
            <form
              className="space-y-3 border-t pt-4"
              onSubmit={(event) => {
                event.preventDefault()
                onSave(mark)
              }}
            >
              <h3 className="font-semibold">{t('myHarness.board.local', 'Local annotations')}</h3>
              <div className="flex flex-wrap items-center gap-3">
                <span>{stageLabel}</span>
                <Select
                  value={mark.stage ?? 'auto'}
                  onValueChange={(value) =>
                    setMark({ ...mark, stage: stages.find((stage) => stage === value) })
                  }
                >
                  <SelectTrigger aria-label={stageLabel} size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">
                      {t('myHarness.board.auto', 'Automatic')} · {names[card.automatic]}
                    </SelectItem>
                    {stages.map((stage) => (
                      <SelectItem key={stage} value={stage}>
                        {names[stage]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={!!mark.hidden}
                    onCheckedChange={(value) => setMark({ ...mark, hidden: !!value })}
                  />
                  {t('myHarness.board.ignore', 'Ignore')}
                </label>
              </div>
              <label className="flex items-center gap-2">
                <span className="shrink-0">{t('myHarness.board.duplicate', 'Duplicate of')}</span>
                <Input
                  density="compact"
                  placeholder="#123"
                  value={mark.duplicate ?? ''}
                  onChange={(e) => setMark({ ...mark, duplicate: e.target.value })}
                />
              </label>
              <Textarea
                value={mark.note ?? ''}
                aria-label={t('myHarness.board.note', 'Note')}
                placeholder={t('myHarness.board.note', 'Note')}
                onChange={(e) => setMark({ ...mark, note: e.target.value })}
              />
              <Button size="sm" type="submit">
                {t('myHarness.board.save', 'Save')}
              </Button>
            </form>
          </aside>
        </div>
      </div>
    </RailPageScroll>
  )
}
