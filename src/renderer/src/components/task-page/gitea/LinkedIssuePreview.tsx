import { useEffect, useReducer, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { GiteaBoardApi, GiteaTimeline } from '../../../../../shared/source-control/gitea-board'
import type { LinkedIssue } from '../../right-sidebar/activity-bar/use-right-sidebar-activity-items'
import { IssueDiscussion } from './IssueDiscussion'
import { IssueLabels } from './IssueLabels'

type Preview = Awaited<ReturnType<GiteaBoardApi['preview']>>

export default function LinkedIssuePreview({
  issues,
  manage
}: {
  issues: LinkedIssue[]
  manage: () => void
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-2 px-3 pt-3 text-xs">
        <span>关联 Issue · {issues.length}</span>
        <Button size="xs" variant="outline" onClick={manage}>
          {issues.length ? '管理关联' : '关联 Issue'}
        </Button>
      </div>
      {issues.length > 0 && <IssuePreview issues={issues} />}
    </>
  )
}

function IssuePreview({ issues }: { issues: LinkedIssue[] }) {
  const [selected, setSelected] = useState(issues[0].url)
  const [revision, refresh] = useReducer((value: number) => value + 1, 0)
  const server = useAppStoreKey('settings', (settings) => settings?.giteaApiBaseUrl)
  const current = issues.find((item) => item.url === selected) ?? issues[0]
  if (selected !== current.url) {
    setSelected(current.url)
  }
  useEffect(() => window.api.giteaBoard.onConnectionChanged(refresh), [refresh])
  return (
    <PreviewContent
      key={JSON.stringify([current.url, server, revision])}
      current={current}
      issues={issues}
      select={setSelected}
      refresh={refresh}
    />
  )
}

function PreviewContent({
  current,
  issues,
  select,
  refresh
}: {
  current: LinkedIssue
  issues: LinkedIssue[]
  select: (url: string) => void
  refresh: () => void
}) {
  const t = useTranslate()
  const [preview, setPreview] = useState<Preview | null>()
  const [timeline, setTimeline] = useState<GiteaTimeline | null>()
  const { url } = current
  const [repo, number] = current.identifier.split('#')
  useEffect(() => {
    let cancelled = false
    async function load() {
      const result = await window.api.giteaBoard.preview(url).catch(() => null)
      if (!cancelled) {
        setPreview(result)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [url])
  useEffect(() => {
    if (!preview || timeline !== undefined) {
      return
    }
    let cancelled = false
    void window.api.giteaBoard
      .previewTimeline(preview.issue.url, preview.generation)
      .catch(() => null)
      .then((result) => {
        if (!cancelled) {
          setTimeline(result)
        }
      })
    return () => {
      cancelled = true
    }
  }, [preview, timeline])
  const issue = preview?.issue
  const open = issue?.state === 'open'
  return (
    <div className="scrollbar-sleek min-h-0 flex-1 space-y-4 overflow-auto p-3 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {issues.length > 1 ? (
          <Select value={url} onValueChange={select}>
            <SelectTrigger
              size="xs"
              className="min-w-0 flex-1 font-mono"
              aria-label={t('myHarness.board.linkedIssue', 'Gitea issue')}
            >
              <SelectValue>
                <span className="flex min-w-0">
                  <span className="truncate">{repo}</span>
                  {number && <span className="shrink-0">#{number}</span>}
                </span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" align="start" className="max-w-sm wrap-anywhere">
              {issues.map((item) => (
                <SelectItem key={item.url} value={item.url} description={item.title}>
                  {item.identifier}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <span className="font-mono text-xs text-muted-foreground">
            {issue ? `${issue.repo}#${issue.number}` : current.identifier}
          </span>
        )}
        <Button variant="outline" size="xs" disabled={preview === undefined} onClick={refresh}>
          {t('myHarness.refresh', 'Refresh')}
        </Button>
      </div>
      {preview === undefined ? (
        <DelayedLoadingStatus label={t('myHarness.board.loading', 'Loading issues…')} />
      ) : !preview ? (
        <p role="alert" className="text-xs text-destructive">
          {t(
            'myHarness.board.failed',
            'Could not load Gitea. Check the connection, token and repository permissions, then refresh.'
          )}
        </p>
      ) : (
        <>
          <h2 className="font-semibold select-text">{preview.issue.title}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={open ? 'success' : 'secondary'}>
              {open ? t('myHarness.open', 'Open') : t('myHarness.board.closed', 'Closed')}
            </Badge>
            <IssueLabels issue={preview.issue} />
          </div>
          <Button
            size="xs"
            variant="outline"
            onClick={(event) => openAppHttpLink(preview.issue.url, { event })}
          >
            <ExternalLink />
            {t('myHarness.board.link', 'Open in Gitea')}
          </Button>
          <IssueDiscussion
            issue={preview.issue}
            timeline={timeline}
            retry={() => setTimeline(undefined)}
          />
        </>
      )}
    </div>
  )
}
