import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { CommentMarkdownAsync } from '@/components/comment-markdown/comment-markdown-lazy'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useTranslate, useIntlLocale, type Translate } from '@/i18n/use-translate'
import type { GiteaTimeline } from '../../../../../shared/source-control/gitea-board'
import type { WorkflowIssue } from '../../../../../shared/source-control/gitea-workflow'

export function issueEventLabels(t: Translate): Record<string, string> {
  return {
    comment: t('myHarness.board.comment', 'Comment'),
    label: t('myHarness.board.label', 'Label'),
    assignees: t('myHarness.board.assignees', 'Assignees'),
    close: t('myHarness.board.closed', 'Closed'),
    reopen: t('myHarness.board.reopen', 'Reopened')
  }
}

export function IssueDiscussion({
  issue,
  timeline,
  retry
}: {
  issue: WorkflowIssue
  timeline?: GiteaTimeline | null
  retry: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const date = (at: number) => new Date(at).toLocaleString(locale)
  const eventLabels = issueEventLabels(t)
  function markdown(content: string) {
    return (
      <CommentMarkdownAsync
        variant="document"
        className="select-text"
        content={content}
        linkQualifiedGitHubReferences={false}
        onLinkClick={(event, href) => {
          event.preventDefault()
          if (href && URL.canParse(href, issue.url)) {
            openAppHttpLink(new URL(href, issue.url).href, { event })
          }
        }}
      />
    )
  }
  return (
    <>
      {issue.body && (
        <div className="rounded-xl border bg-card p-4 text-card-foreground">
          {markdown(issue.body)}
        </div>
      )}
      <h3 className="font-semibold">{t('myHarness.board.timeline', 'Activity')}</h3>
      {timeline === undefined ? (
        <DelayedLoadingStatus label={t('myHarness.board.reading', 'Loading activity…')} />
      ) : timeline === null ? (
        <Button size="sm" variant="outline" onClick={retry}>
          {t('myHarness.board.retry', 'Retry loading activity')}
        </Button>
      ) : (
        timeline.events.map((entry, index) =>
          entry.type === 'comment' ? (
            <article
              key={index}
              className="overflow-hidden rounded-xl border bg-card text-card-foreground"
            >
              <header className="flex flex-wrap items-center gap-2 border-b bg-muted/50 px-4 py-2 text-xs">
                <strong>{entry.actor}</strong>
                <span className="text-muted-foreground">{date(entry.at)}</span>
              </header>
              <div className="p-4">{markdown(entry.text)}</div>
            </article>
          ) : (
            <p key={index} className="border-l-2 pl-3 text-xs text-muted-foreground">
              {entry.actor} · {eventLabels[entry.type] ?? entry.type} {entry.text} ·{' '}
              {date(entry.at)}
            </p>
          )
        )
      )}
    </>
  )
}
