import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { errorMessage } from '../../../../../shared/errors/error-message'
import {
  canCommit,
  type SvnEntry,
  type SvnStatus,
  type SvnOperation,
  type SvnResult
} from '../../../../../shared/rpc-contract/source-control/svn-params'
import { callSvn } from '@/runtime/source-control/runtime-svn'
import { captureRuntimeTargetPairing } from '@/runtime/rpc/environment-revisions/runtime-target-pairing'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

export default function SvnBoard({
  workspaceId,
  directory,
  environmentId,
  onClose
}: {
  workspaceId: string
  directory: string
  environmentId: string | null
  onClose: () => void
}) {
  const [pairing] = useState(() =>
    captureRuntimeTargetPairing(runtimeTargetForOwnerEnvironment(environmentId))
  )
  const run = useCallback(
    (operation: SvnOperation, confirmed?: true, signal?: AbortSignal) =>
      callSvn(pairing.target, workspaceId, directory, operation, confirmed, signal),
    [pairing, workspaceId, directory]
  )
  return <WorkingCopyDialog directory={directory} run={run} onClose={onClose} />
}

type Run = (operation: SvnOperation, confirmed?: true, signal?: AbortSignal) => Promise<SvnResult>
type Write = Exclude<SvnOperation, { action: 'status' | 'diff' }>

function Preview({ entry, run }: { entry: SvnEntry; run: Run }) {
  const t = useTranslate()
  const [diff, setDiff] = useState<string>()
  const [error, setError] = useState('')
  useEffect(() => {
    if (entry.item === 'unversioned') {
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    void run({ action: 'diff', path: entry.path }, undefined, signal)
      .then((result) => {
        if (!signal.aborted && result.action === 'diff') {
          setDiff(result.diff)
        }
      })
      .catch((reason) => {
        if (!signal.aborted) {
          setError(errorMessage(reason))
        }
      })
    return () => controller.abort()
  }, [entry, run])
  if (entry.item === 'unversioned') {
    return (
      <p className="p-3 text-muted-foreground">
        {t('svn.untracked', 'Add this path to preview its changes.')}
      </p>
    )
  }
  if (error) {
    return (
      <p role="alert" className="p-3 break-all text-destructive">
        {error}
      </p>
    )
  }
  if (!diff) {
    return (
      <p className="p-3 text-muted-foreground">
        {diff === undefined ? t('svn.loading', 'Loading…') : t('svn.emptyDiff', 'No text changes')}
      </p>
    )
  }
  const lines = diff.slice(0, 256000).split('\n')
  return (
    <pre className="min-w-fit font-mono leading-5">
      {lines.slice(0, 3000).map((line, i) => (
        <span
          key={i}
          className={
            line.startsWith('+')
              ? 'bg-(--diff-added-background)'
              : line.startsWith('-')
                ? 'bg-(--diff-removed-background)'
                : undefined
          }
        >
          {line}
          {'\n'}
        </span>
      ))}
      {(lines.length > 3000 || diff.length > 256000) && t('svn.truncated', 'Preview truncated')}
    </pre>
  )
}

export function WorkingCopyDialog({
  directory,
  run,
  onClose
}: {
  directory: string
  run: Run
  onClose: () => void
}) {
  const t = useTranslate()
  const [status, setStatus] = useState<SvnStatus>()
  const [selected, setSelected] = useState<string[]>([])
  const [current, setCurrent] = useState<SvnEntry>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [output, setOutput] = useState('')
  const [pending, setPending] = useState<Write>()
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true)
      setSelected([])
      setCurrent(undefined)
      setStatus(undefined)
      try {
        const result = await run({ action: 'status' }, undefined, signal)
        if (!signal?.aborted && result.action === 'status') {
          setStatus(result)
          setCurrent(result.entries[0])
        }
      } catch (reason) {
        if (!signal?.aborted) {
          setError(errorMessage(reason))
        }
      } finally {
        if (!signal?.aborted) {
          setBusy(false)
        }
      }
    },
    [run]
  )
  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  async function execute(operation: Write) {
    setPending(undefined)
    setBusy(true)
    setOutput('')
    setError('')
    try {
      const result = await run(operation, true)
      if ('output' in result) {
        setOutput(result.output)
      }
      if (operation.action === 'commit') {
        setMessage('')
      }
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      await refresh()
    }
  }
  const labels: Record<string, string> = {
    modified: t('svn.modified', 'Modified'),
    added: t('svn.added', 'Added'),
    deleted: t('svn.deleted', 'Deleted'),
    missing: t('svn.missing', 'Missing'),
    unversioned: t('svn.new', 'Unversioned'),
    replaced: t('svn.replaced', 'Replaced'),
    normal: t('svn.property', 'Properties')
  }
  const actions = {
    update: t('svn.update', 'Update'),
    add: t('svn.add', 'Add'),
    commit: t('svn.commit', 'Commit')
  }
  const entries = status?.entries ?? []
  const conflicts = entries.filter((entry) => entry.conflicted).length
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        size="review"
        surface="security"
        showCloseButton
        busy={busy && !!status}
        className="h-[min(42rem,90dvh)] sm:max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle>
            {t('svn.title', 'SVN working copy')} {status && ` · r${status.revision}`}
          </DialogTitle>
          <DialogDescription className="truncate" title={directory}>
            {directory}
          </DialogDescription>
          {status && (
            <div className="truncate font-mono text-xs text-muted-foreground" title={status.url}>
              {status.url}
            </div>
          )}
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span>
            {t('svn.changes', 'Changes')} · {entries.length}
          </span>
          {conflicts > 0 && (
            <span className="text-destructive">
              {t('svn.conflict', 'Conflict')} · {conflicts}
            </span>
          )}
          <span className="flex-1" />
          {busy && <span role="status">{t('svn.busy', 'Running SVN…')}</span>}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setError('')
              setOutput('')
              void refresh()
            }}
          >
            {t('svn.refresh', 'Refresh')}
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={busy || !status}
            onClick={() => setPending({ action: 'update' })}
          >
            {actions.update}
          </Button>
        </div>
        {error && (
          <div
            role="alert"
            className="scrollbar-sleek max-h-24 overflow-auto text-xs break-all whitespace-pre-wrap text-destructive"
          >
            {error}
          </div>
        )}
        {output && (
          <div
            role="status"
            className="scrollbar-sleek max-h-20 overflow-auto font-mono text-xs whitespace-pre-wrap"
          >
            {output}
          </div>
        )}
        <div className="grid min-h-0 flex-1 grid-rows-2 overflow-hidden rounded-md border text-xs sm:grid-cols-[36%_1fr] sm:grid-rows-1">
          <div className="scrollbar-sleek overflow-auto border-b sm:border-r sm:border-b-0">
            {status && entries.length === 0 && (
              <p className="p-3 text-muted-foreground">{t('svn.clean', 'No local changes')}</p>
            )}
            {entries.map((entry) => (
              <div
                key={entry.path}
                data-current={current === entry}
                className="flex items-center gap-2 px-2 hover:bg-accent data-[current=true]:bg-accent"
              >
                {entry.item === 'unversioned' ? (
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() => setPending({ action: 'add', paths: [entry.path] })}
                  >
                    {actions.add}
                  </Button>
                ) : (
                  <Checkbox
                    aria-label={entry.path}
                    disabled={busy || !canCommit(entry)}
                    checked={selected.includes(entry.path)}
                    onCheckedChange={(checked) =>
                      setSelected((paths) =>
                        checked
                          ? [...paths, entry.path]
                          : paths.filter((path) => path !== entry.path)
                      )
                    }
                  />
                )}
                <Button
                  variant="ghost-inset"
                  size="sm"
                  disabled={busy}
                  onClick={() => setCurrent(entry)}
                  className="h-auto min-w-0 flex-1 flex-wrap justify-between gap-1 px-1 py-2 text-xs"
                >
                  <span className="font-mono break-all whitespace-normal">{entry.path}</span>
                  <span className={entry.conflicted ? 'text-destructive' : 'text-muted-foreground'}>
                    {entry.conflicted
                      ? t('svn.conflict', 'Conflict')
                      : (labels[entry.item] ?? entry.item)}
                  </span>
                </Button>
              </div>
            ))}
          </div>
          <div className="scrollbar-editor min-w-0 overflow-auto bg-editor-surface p-2">
            {current && <Preview key={current.path} entry={current} run={run} />}
          </div>
        </div>
        <div className="flex items-end gap-3">
          <Textarea
            className="min-h-12 resize-none text-sm"
            rows={2}
            disabled={busy || !status}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            aria-label={t('svn.message', 'Commit message')}
            placeholder={t('svn.message', 'Commit message')}
          />
          <Button
            size="sm"
            disabled={busy || !selected.length || !message.trim()}
            onClick={() => setPending({ action: 'commit', paths: selected, message })}
          >
            {actions.commit} ({selected.length})
          </Button>
        </div>
        {pending && (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) {
                setPending(undefined)
              }
            }}
          >
            <DialogContent size="confirm" surface="security" initialFocus="cancel" scrollable>
              <DialogHeader>
                <DialogTitle>SVN · {actions[pending.action]}</DialogTitle>
                <DialogDescription className="break-all">{directory}</DialogDescription>
              </DialogHeader>
              {pending.action === 'update' ? (
                <p className="text-sm">
                  {t(
                    'svn.confirmUpdate',
                    'Update this directory and merge incoming changes? Conflicts will be left for review.'
                  )}
                </p>
              ) : (
                <>
                  <div className="font-mono text-xs break-all whitespace-pre-wrap">
                    {pending.paths.join('\n')}
                  </div>
                  {pending.action === 'commit' && (
                    <p className="text-sm break-all whitespace-pre-wrap">{pending.message}</p>
                  )}
                </>
              )}
              <DialogFooter>
                <Button
                  data-dialog-cancel
                  variant="ghost"
                  size="sm"
                  onClick={() => setPending(undefined)}
                >
                  {t('svn.cancel', 'Cancel')}
                </Button>
                <Button size="sm" onClick={() => void execute(pending)}>
                  {actions[pending.action]}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  )
}
