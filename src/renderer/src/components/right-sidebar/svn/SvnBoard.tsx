import { runWithFinally } from '@/lib/run-with-finally'
import { SvnDiff } from '@/components/SvnDiff'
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
  canRevert,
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
  environmentId
}: {
  workspaceId: string
  directory: string
  environmentId: string | null
}) {
  const [pairing] = useState(() =>
    captureRuntimeTargetPairing(runtimeTargetForOwnerEnvironment(environmentId))
  )
  const run = useCallback(
    (operation: SvnOperation, confirmed?: true, signal?: AbortSignal) =>
      callSvn(pairing.target, workspaceId, directory, operation, confirmed, signal),
    [pairing, workspaceId, directory]
  )
  return <WorkingCopyPanel directory={directory} run={run} />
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
  return <SvnDiff diff={diff} />
}

export function WorkingCopyPanel({ directory, run }: { directory: string; run: Run }) {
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
      await runWithFinally(
        async () => {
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
          }
        },
        () => {
          if (!signal?.aborted) {
            setBusy(false)
          }
        }
      )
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
    await runWithFinally(
      async () => {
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
        }
      },
      async () => {
        await refresh()
      }
    )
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
    revert: t('svn.revert', 'Revert'),
    update: t('svn.update', 'Update'),
    add: t('svn.add', 'Add'),
    commit: t('svn.commit', 'Commit')
  }
  const entries = status?.entries ?? []
  const conflicts = entries.filter((entry) => entry.conflicted).length
  const chosen = entries.filter((entry) => selected.includes(entry.path))
  return (
    <section className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-3">
      <div className="min-w-0 space-y-1">
        <h2 className="text-sm font-medium">
          {t('svn.title', 'SVN working copy')} {status && ` · r${status.revision}`}
        </h2>
        <div className="truncate text-xs text-muted-foreground" title={directory}>
          {directory}
        </div>
        {status && (
          <div className="truncate font-mono text-xs text-muted-foreground" title={status.url}>
            {status.url}
          </div>
        )}
      </div>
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
      <div className="grid min-h-48 flex-1 grid-rows-2 overflow-hidden rounded-md border text-xs">
        <div className="scrollbar-sleek overflow-auto border-b">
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
                  disabled={busy || !canRevert(entry)}
                  checked={selected.includes(entry.path)}
                  onCheckedChange={(checked) =>
                    setSelected((paths) =>
                      checked ? [...paths, entry.path] : paths.filter((path) => path !== entry.path)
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
      <div className="flex flex-col gap-2">
        <Textarea
          className="min-h-12 resize-none text-sm"
          rows={2}
          disabled={busy || !status}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          aria-label={t('svn.message', 'Commit message')}
          placeholder={t('svn.message', 'Commit message')}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !chosen.length}
            onClick={() => setPending({ action: 'revert', paths: selected })}
          >
            {actions.revert} ({chosen.length})
          </Button>
          <Button
            size="sm"
            disabled={busy || !chosen.length || !chosen.every(canCommit) || !message.trim()}
            onClick={() => setPending({ action: 'commit', paths: selected, message })}
          >
            {actions.commit} ({selected.length})
          </Button>
        </div>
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
                {pending.action === 'revert' && (
                  <p className="text-sm text-destructive">
                    {t(
                      'svn.confirmRevert',
                      'Discard local changes to these paths? This cannot be undone.'
                    )}
                  </p>
                )}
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
              <Button
                size="sm"
                variant={pending.action === 'revert' ? 'destructive' : 'default'}
                onClick={() => void execute(pending)}
              >
                {actions[pending.action]}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
