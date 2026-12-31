import { cn } from '@/lib/class-names'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { SvnDiff } from '@/components/SvnDiff'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SvnChange, SvnRevision } from '../../../../../shared/source-control/svn-board'

function RevisionDiff({ id, revision, file }: { id: string; revision: number; file: SvnChange }) {
  const t = useTranslate()
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    setError('')
    setText(undefined)
    let cancelled = false
    void window.api.svnBoard
      .diff(id, revision, file)
      .then((value) => {
        if (!cancelled) {
          setText(value)
        }
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(errorMessage(reason))
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, revision, file])
  if (error) {
    return (
      <p role="alert" className="break-all text-destructive">
        {error}
      </p>
    )
  }
  if (text === undefined) {
    return <DelayedLoadingStatus label={t('svn.loading', 'Loading…')} />
  }
  return text ? (
    <SvnDiff diff={text} />
  ) : (
    <p className="text-muted-foreground">{t('svn.emptyDiff', 'No text changes')}</p>
  )
}

function ChangedFiles({ id, entry }: { id: string; entry: SvnRevision }) {
  const t = useTranslate()
  const [path, setPath] = useState<string>()
  const [changes, setChanges] = useState<SvnChange[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let cancelled = false
    void window.api.svnBoard
      .changes(id, entry.revision)
      .then((files) => {
        if (!cancelled) {
          setChanges(files)
        }
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(errorMessage(reason))
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, entry.revision])
  const selected = changes?.find((file) => file.path === path)
  return (
    <div className="flex min-h-0 flex-col border-t text-xs">
      <div className="scrollbar-sleek max-h-24 shrink-0 overflow-auto border-b px-4 py-2 break-words whitespace-pre-wrap">
        <span className="mr-3 font-mono text-muted-foreground">r{entry.revision}</span>
        {entry.message}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(12rem,32%)_1fr] @max-[54rem]/rail-page:grid-cols-1 @max-[54rem]/rail-page:grid-rows-[38%_1fr]">
        <div className="scrollbar-sleek overflow-auto border-r @max-[54rem]/rail-page:border-r-0 @max-[54rem]/rail-page:border-b">
          <h3 className="sticky top-0 z-10 bg-background px-4 py-2 font-medium text-muted-foreground">
            {t('svn.changes', 'Changes')} {changes && ` · ${changes.length}`}
          </h3>
          {error ? (
            <p role="alert" className="p-4 break-all text-destructive">
              {error}
            </p>
          ) : !changes ? (
            <DelayedLoadingStatus className="p-4" label={t('svn.loading', 'Loading…')} />
          ) : changes.length === 0 ? (
            <p className="p-4 text-muted-foreground">
              {t('svn.noChanges', 'No visible changes in this directory.')}
            </p>
          ) : null}
          {changes?.map((file) => (
            <Button
              key={file.path}
              variant="ghost-inset"
              size="sm"
              disabled={file.directory}
              className="h-auto w-full justify-start gap-2 rounded-none px-4 py-1.5 font-mono text-xs font-normal data-[current=true]:bg-accent"
              title={file.path}
              data-current={file === selected}
              aria-pressed={file === selected}
              onClick={() => setPath(file.path)}
            >
              <span className="shrink-0 font-medium text-muted-foreground">{file.action}</span>
              <span className="break-all whitespace-normal text-left">
                {file.path}
                {file.directory ? '/' : ''}
              </span>
            </Button>
          ))}
        </div>
        <div key={path} className="scrollbar-editor min-w-0 overflow-auto bg-editor-surface p-3">
          {selected ? (
            <RevisionDiff id={id} revision={entry.revision} file={selected} />
          ) : (
            <p className="text-muted-foreground">
              {t('svn.selectFile', 'Select a file to view its diff.')}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

const columns =
  'grid grid-cols-[6rem_7rem_10rem_minmax(0,1fr)] items-center gap-2 px-4 text-xs @max-[54rem]/rail-page:grid-cols-[5rem_minmax(0,1fr)_minmax(0,2fr)]'

export function ProjectHistory({
  id,
  refresh,
  onLatest
}: {
  id: string
  refresh: number
  onLatest?: (id: string, latest: SvnRevision | null | 'error') => void
}) {
  const t = useTranslate()
  const [rows, setRows] = useState<SvnRevision[]>([])
  const [revision, setRevision] = useState<number>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [more, setMore] = useState(false)
  const [page, setPage] = useState<{ before: number; refresh: number }>()
  const oldest = rows.at(-1)
  const selected = rows.find((entry) => entry.revision === revision) ?? rows[0]
  useEffect(() => {
    const before = page?.refresh === refresh ? page.before : undefined
    let cancelled = false
    let running = false
    async function load(cursor?: number, summaryOnly = false) {
      if (running) {
        return
      }
      running = true
      if (!summaryOnly) {
        setBusy(true)
        setError('')
      }
      try {
        const next = await window.api.svnBoard.log(id, cursor, summaryOnly)
        if (cancelled) {
          return
        }
        if (!cursor) {
          onLatest?.(id, next[0] ?? null)
        }
        if (!summaryOnly) {
          setRows((old) => (cursor ? [...old, ...next] : next))
          setMore(next.length === 50)
        }
      } catch (reason) {
        if (!cancelled) {
          if (!cursor) {
            onLatest?.(id, 'error')
          }
          if (!summaryOnly) {
            setError(errorMessage(reason))
          }
        }
      }
      running = false
      if (!cancelled) {
        setBusy(false)
      }
    }
    void load(before)
    const stop = installWindowVisibilityInterval({
      intervalMs: 300000,
      run: () => {
        if (!before || onLatest) {
          void load(undefined, !!before)
        }
      }
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [id, page, refresh, onLatest])
  return (
    <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[42%_1fr]">
      <div className="scrollbar-sleek overflow-auto">
        <div
          className={cn(
            columns,
            'sticky top-0 z-10 border-b bg-background py-2 font-medium text-muted-foreground'
          )}
        >
          <span>{t('svn.revision', 'Revision')}</span>
          <span>{t('svn.author', 'Author')}</span>
          <span className="@max-[54rem]/rail-page:hidden">{t('svn.date', 'Date')}</span>
          <span>{t('svn.message', 'Commit message')}</span>
        </div>
        {error && (
          <p role="alert" className="p-4 text-xs break-all text-destructive">
            {error}
          </p>
        )}
        {rows.map((entry) => (
          <Button
            key={entry.revision}
            variant="ghost-inset"
            size="sm"
            className={cn(
              columns,
              'h-auto w-full rounded-none py-2 text-left font-normal data-[current=true]:bg-accent'
            )}
            data-current={selected === entry}
            aria-pressed={selected === entry}
            onClick={() => setRevision(entry.revision)}
          >
            <span className="font-mono">r{entry.revision}</span>
            <span className="truncate" title={entry.author}>
              {entry.author}
            </span>
            <time
              className="truncate text-muted-foreground @max-[54rem]/rail-page:hidden"
              dateTime={entry.date}
            >
              {entry.date && new Date(entry.date).toLocaleString()}
            </time>
            <span className="truncate" title={entry.message}>
              {entry.message}
            </span>
          </Button>
        ))}
        {busy ? (
          <DelayedLoadingStatus className="p-4" label={t('svn.loading', 'Loading…')} />
        ) : more && oldest ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setPage({ before: oldest.revision, refresh })}
          >
            {t('svn.more', 'Load older revisions')}
          </Button>
        ) : (
          !rows.length &&
          !error && (
            <p className="p-4 text-xs text-muted-foreground">
              {t('svn.noLog', 'No revisions found.')}
            </p>
          )
        )}
      </div>
      {selected && (
        <ChangedFiles key={`${selected.revision}:${refresh}`} id={id} entry={selected} />
      )}
    </div>
  )
}
