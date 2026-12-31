import { useEffect, useState } from 'react'
import { ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SvnBrowser, SvnDirectory } from '../../../../../shared/source-control/svn-board'
import { ProjectHistory } from './ProjectHistory'

type BrowserActions = {
  onSaved: (id: string) => void
  refresh: number
  busy: boolean
  setBusy: (value: boolean) => void
}

export function DirectoryBrowser({
  connectionId,
  ...actions
}: BrowserActions & { connectionId: string }) {
  const t = useTranslate()
  const [browser, setBrowser] = useState<SvnBrowser>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let cancelled = false
    let opened: string | undefined
    setError('')
    void window.api.svnBoard
      .open(connectionId)
      .then((result) => {
        if (cancelled) {
          void window.api.svnBoard.disconnect(result.directory.id)
          return
        }
        opened = result.directory.id
        setBrowser(result)
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(errorMessage(reason))
        }
      })
    return () => {
      cancelled = true
      if (opened) {
        void window.api.svnBoard.disconnect(opened)
      }
    }
  }, [connectionId, retry])
  if (error) {
    return (
      <div className="space-y-2 p-3">
        <p role="alert" className="text-xs break-all text-destructive">
          {error}
        </p>
        <Button variant="outline" size="sm" onClick={() => setRetry((n) => n + 1)}>
          {t('svn.retry', 'Retry')}
        </Button>
      </div>
    )
  }
  return browser ? (
    <div className="@container/rail-page flex min-h-0 flex-1 flex-col">
      <DirectoryTree browser={browser} {...actions} />
    </div>
  ) : (
    <DelayedLoadingStatus className="m-3" label={t('svn.listing', 'Loading directories…')} />
  )
}

function DirectoryTree({
  browser,
  onSaved,
  refresh,
  busy,
  setBusy
}: BrowserActions & { browser: SvnBrowser }) {
  const t = useTranslate()
  const [trail, setTrail] = useState([...browser.parents, browser.directory])
  const current = trail.at(-1) ?? browser.directory
  const [selected, setSelected] = useState<SvnDirectory[]>([])
  const [children, setChildren] = useState<SvnDirectory[]>()
  const [listingError, setListingError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [retry, setRetry] = useState(0)
  const [preview, setPreview] = useState<SvnDirectory>()
  useEffect(() => {
    let cancelled = false
    setChildren(undefined)
    setListingError('')
    void window.api.svnBoard
      .directories(current.id)
      .then((result) => {
        if (!cancelled) {
          setChildren(result)
        }
      })
      .catch((reason) => {
        if (!cancelled) {
          setListingError(errorMessage(reason))
        }
      })
    return () => {
      cancelled = true
    }
  }, [current.id, retry, refresh])
  function toggle(node: SvnDirectory, checked: boolean) {
    setSelected((old) => (checked ? [...old, node] : old.filter((item) => item.id !== node.id)))
    if (checked) {
      setPreview(node)
    }
  }
  async function watch() {
    setBusy(true)
    setSaveError('')
    await runWithFinally(
      async () => {
        try {
          onSaved(await window.api.svnBoard.watch(selected.map((item) => item.id)))
        } catch (reason) {
          setSaveError(errorMessage(reason))
        }
      },
      () => setBusy(false)
    )
  }
  function row(node: SvnDirectory) {
    const active = current.id === node.id
    return (
      <div key={node.id} className="flex items-center gap-2 px-3 py-0.5">
        <Checkbox
          aria-label={node.path}
          disabled={busy}
          checked={selected.some((item) => item.id === node.id)}
          onCheckedChange={(checked) => toggle(node, checked === true)}
        />
        <Button
          size="sm"
          variant="ghost-inset"
          className="min-w-0 flex-1 justify-start"
          title={node.path}
          onClick={() => {
            if (!active) {
              setTrail([...trail, node])
            }
            setPreview(node)
          }}
        >
          {active ? <FolderOpen /> : <Folder />}
          <span className="truncate">
            {active ? t('svn.current', 'Current directory') : node.name}
          </span>
          {!active && <ChevronRight className="ml-auto" />}
        </Button>
      </div>
    )
  }
  return (
    <>
      <div className="flex min-h-0 flex-1 @max-[48rem]/rail-page:flex-col">
        <div className="flex min-h-0 w-60 shrink-0 flex-col border-r @max-[48rem]/rail-page:h-1/2 @max-[48rem]/rail-page:w-full @max-[48rem]/rail-page:border-r-0 @max-[48rem]/rail-page:border-b">
          <nav className="scrollbar-sleek flex shrink-0 flex-wrap items-center overflow-auto border-b px-2 py-1 max-h-28">
            {trail.map((node, index) => (
              <Button
                key={node.id}
                variant="ghost-inset"
                size="sm"
                className="max-w-full shrink-0"
                title={node.path}
                onClick={() => {
                  setTrail(trail.slice(0, index + 1))
                  setPreview(node)
                }}
              >
                {index > 0 && <ChevronRight />}
                <span className="truncate">{node.name}</span>
              </Button>
            ))}
            {!trail.some((item) => item.id === browser.directory.id) && (
              <Button
                variant="link"
                size="sm"
                onClick={() => {
                  setTrail([...browser.parents, browser.directory])
                  setPreview(undefined)
                }}
              >
                {t('svn.resetPath', 'Go to start')}
              </Button>
            )}
          </nav>
          <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto py-1">
            {row(current)}
            {listingError ? (
              <div className="space-y-2 p-3">
                <p role="alert" className="text-xs break-all text-destructive">
                  {listingError}
                </p>
                <Button variant="outline" size="sm" onClick={() => setRetry((n) => n + 1)}>
                  {t('svn.retry', 'Retry')}
                </Button>
              </div>
            ) : !children ? (
              <DelayedLoadingStatus
                className="m-3"
                label={t('svn.listing', 'Loading directories…')}
              />
            ) : children.length ? (
              children.map(row)
            ) : (
              <p className="p-3 text-xs text-muted-foreground">
                {t('svn.emptyDirectory', 'No visible subdirectories.')}
              </p>
            )}
          </div>
          {selected.length > 0 && (
            <div className="scrollbar-sleek max-h-24 shrink-0 overflow-auto border-t py-1">
              {selected.map((node) => (
                <div key={node.id} className="flex items-center gap-2 px-3">
                  <Checkbox
                    checked
                    disabled={busy}
                    aria-label={node.path}
                    onCheckedChange={() => toggle(node, false)}
                  />
                  <Button
                    variant="ghost-inset"
                    size="sm"
                    className="min-w-0 flex-1 justify-start"
                    title={node.path}
                    onClick={() => setPreview(node)}
                  >
                    <span className="truncate font-mono text-xs">{node.path}</span>
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {preview ? (
            <>
              <div className="truncate border-b px-4 py-2 font-mono text-xs" title={preview.path}>
                {preview.path}
              </div>
              <ProjectHistory key={preview.id} id={preview.id} refresh={refresh} />
            </>
          ) : (
            <p className="m-auto p-4 text-sm text-muted-foreground">
              {t(
                'svn.preview',
                'Open a directory to preview its history. Check directories to watch them.'
              )}
            </p>
          )}
        </div>
      </div>
      <div className="rail-page-row-gutter flex shrink-0 items-center justify-end gap-2 border-t py-2">
        {saveError && (
          <p role="alert" className="text-xs break-all text-destructive">
            {saveError}
          </p>
        )}
        <Button size="sm" disabled={busy || !selected.length} onClick={() => void watch()}>
          {busy ? t('svn.saving', 'Saving…') : t('svn.start', 'Watch directories')} ·{' '}
          {selected.length}
        </Button>
      </div>
    </>
  )
}
