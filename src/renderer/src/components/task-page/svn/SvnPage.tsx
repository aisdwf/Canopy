import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { Folder, FolderMinus, Server, Plus, Settings2 } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useMobilePageEscape } from '@/components/mobile/use-mobile-page-escape'
import { RailPage, RailPageNotice } from '@/components/rail-page/RailPage'
import {
  RailPageHeader,
  RailPageRefreshButton,
  RailPageSecondaryButton,
  RailPagePrimaryButton
} from '@/components/rail-page/RailPageHeader'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { appStoreActions } from '@/store/actions'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { decodeURIComponentOrOriginal } from '../../../../../shared/text/lenient-uri-decoding'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { mapWithConcurrency } from '../../../../../shared/concurrency/map-with-concurrency'
import type { SvnBoardState, SvnRevision } from '../../../../../shared/source-control/svn-board'
import { DirectoryBrowser } from './DirectoryBrowser'
import { ProjectSettings } from './ProjectSettings'
import { ProjectHistory } from './ProjectHistory'

type Selection = { kind: 'connection' | 'project'; id: string }
type Latest = Record<string, SvnRevision | null | 'error'>

function ConnectionList({
  connections,
  projects,
  latest,
  selected,
  busy,
  onSelect
}: Pick<SvnBoardState, 'connections' | 'projects'> & {
  latest: Latest
  selected?: Selection
  busy: boolean
  onSelect: (item: Selection) => void
}) {
  const t = useTranslate()
  const activeRow = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeRow.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected?.kind, selected?.id])
  const groups = Map.groupBy(projects, (dir) => dir.connectionId)
  function row(item: Selection, url: string, name: string, detail?: string) {
    const active = selected?.kind === item.kind && selected.id === item.id
    const Icon = item.kind === 'connection' ? Server : Folder
    return (
      <Button
        key={`${item.kind}:${item.id}`}
        ref={active ? activeRow : undefined}
        variant="ghost-inset"
        size="inlineInherit"
        disabled={busy}
        className="shrink-0 @max-[48rem]/rail-page:max-w-52"
        title={url}
        data-current={active}
        aria-pressed={active}
        onClick={() => onSelect(item)}
      >
        <span
          className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm data-[current=true]:bg-accent data-[kind=project]:pl-6 @max-[48rem]/rail-page:data-[kind=project]:pl-2"
          data-kind={item.kind}
          data-current={active}
        >
          <Icon className="size-4 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate">{name}</span>
            {detail && (
              <span className="truncate text-xs font-normal text-muted-foreground">{detail}</span>
            )}
          </span>
        </span>
      </Button>
    )
  }
  function latestMessage(id: string) {
    const head = latest[id]
    if (head === 'error') {
      return t('svn.failed', 'History unavailable')
    }
    if (head === null) {
      return t('svn.noLog', 'No revisions found.')
    }
    return head && `r${head.revision} · ${head.message}`
  }
  return (
    <nav
      className="scrollbar-sleek flex w-56 shrink-0 flex-col gap-2 overflow-auto border-r p-2 @max-[48rem]/rail-page:w-full @max-[48rem]/rail-page:flex-row @max-[48rem]/rail-page:border-r-0 @max-[48rem]/rail-page:border-b"
      aria-label={t('svn.connections', 'Connections and watched directories')}
    >
      {connections.map(({ id, url, username, temporary }) => {
        const { host, pathname } = new URL(url)
        const path = decodeURIComponentOrOriginal(pathname)
          .split('/')
          .filter(Boolean)
          .slice(-2)
          .join('/')
        const detail = [username, host, temporary && t('svn.session', 'Temporary')]
          .filter(Boolean)
          .join(' · ')
        return (
          <div key={id} className="flex shrink-0 flex-col gap-0.5 @max-[48rem]/rail-page:flex-row">
            {row({ kind: 'connection', id }, url, path || host, detail)}
            {groups
              .get(id)
              ?.map((dir) =>
                row({ kind: 'project', id: dir.id }, dir.url, dir.name, latestMessage(dir.id))
              )}
          </div>
        )
      })}
    </nav>
  )
}

export default function SvnPage() {
  const t = useTranslate()
  const title = t('svn.board', 'SVN board')
  const add = t('svn.watch', 'Add connection')
  const close = appStoreActions.closeTaskPage
  const web = isWebClientLocation()
  const entry = useAppStoreKey('taskPageData')
  const [board, setBoard] = useState<SvnBoardState>()
  const projects = board?.projects
  const client = board?.client
  const installed = !!client
  const [latest, setLatest] = useState<Latest>({})
  const updateLatest = useCallback((id: string, value: SvnRevision | null | 'error') => {
    setLatest((old) => ({ ...old, [id]: value }))
  }, [])
  const [selection, setSelection] = useState(0)
  const [selected, setSelected] = useState<Selection>()
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState<'add' | 'edit'>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(false)
  const connections = board?.connections
  const browsing =
    selected?.kind === 'connection' && connections?.find((item) => item.id === selected.id)
  const project = browsing
    ? undefined
    : (projects?.find((item) => item.id === selected?.id) ?? projects?.[0])
  const connection =
    browsing || connections?.find((item) => item.id === project?.connectionId) || connections?.[0]
  const settings = project
    ? t('svn.remove', 'Stop watching')
    : t('svn.editConnection', 'Connection settings')
  const currentId = useEffectEvent(() => project?.id)
  useMobilePageEscape(busy ? null : form ? () => setForm(undefined) : close)
  function reload(next?: Selection) {
    setSelected(next)
    setForm(undefined)
    setBoard(undefined)
    setRefresh((n) => n + 1)
  }
  function select(next: Selection) {
    setSelected(next)
    setForm(undefined)
    setSelection((n) => n + 1)
  }
  useEffect(() => {
    if (web) {
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    void window.api.svnBoard
      .list()
      .then((result) => {
        if (cancelled) {
          return
        }
        setBoard(result)
        setSelection((n) => n + 1)
      })
      .catch((reason) => {
        if (!cancelled) {
          setError(errorMessage(reason))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [web, refresh, entry])
  useEffect(() => {
    if (!installed || !projects || form) {
      return
    }
    let cancelled = false
    let running = false
    async function refreshSummaries() {
      if (running) {
        return
      }
      running = true
      await mapWithConcurrency(projects ?? [], 3, async (item) => {
        if (cancelled || item.id === currentId()) {
          return
        }
        try {
          const [head] = await window.api.svnBoard.log(item.id, undefined, true)
          if (!cancelled && item.id !== currentId()) {
            updateLatest(item.id, head ?? null)
          }
        } catch {
          if (!cancelled && item.id !== currentId()) {
            updateLatest(item.id, 'error')
          }
        }
      })
      running = false
    }
    const stop = installWindowVisibilityInterval({
      run: () => void refreshSummaries(),
      intervalMs: 300000
    })
    return () => {
      cancelled = true
      stop()
    }
  }, [installed, projects, form, updateLatest])
  return (
    <RailPage as="main" aria-label={title}>
      <RailPageHeader
        title={title}
        meta={form ? undefined : (project?.url ?? connection?.url)}
        metaTitle={project?.url ?? connection?.url}
        close={{
          label: t('svn.close', 'Close SVN board'),
          tooltip: t('auto.components.skills.SkillsPage.closeTooltip', 'Close · Esc'),
          onClose: close
        }}
        actions={
          !web && (
            <>
              <RailPageRefreshButton
                label={t('svn.refresh', 'Refresh')}
                busy={loading}
                disabled={busy || loading}
                onRefresh={() => setRefresh((n) => n + 1)}
              />
              {connection && !form && (
                <RailPageSecondaryButton
                  icon={project ? <FolderMinus /> : <Settings2 />}
                  disabled={busy}
                  label={settings}
                  aria-label={settings}
                  onClick={() => setForm('edit')}
                />
              )}
              {connection && form !== 'add' && (
                <RailPagePrimaryButton
                  icon={<Plus />}
                  disabled={busy}
                  label={add}
                  aria-label={add}
                  onClick={() => setForm('add')}
                />
              )}
            </>
          )
        }
      />
      {web ? (
        <RailPageNotice>
          {t('myHarness.board.desktop', 'Open this board in the desktop app.')}
        </RailPageNotice>
      ) : (
        <>
          {error && (
            <RailPageNotice>
              <p role="alert" className="text-xs break-all text-destructive">
                {error}
              </p>
            </RailPageNotice>
          )}
          {board && (
            <RailPageNotice className="text-xs">
              <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                {client ? (
                  <span>
                    {client.source === 'bundled'
                      ? t('svn.bundled', 'Bundled')
                      : client.source === 'path'
                        ? t('svn.system', 'System PATH')
                        : t('svn.custom', 'Custom')}{' '}
                    · {t('svn.version', 'SVN {{version}}', { version: client.version })}
                  </span>
                ) : (
                  <span role="alert" className="text-destructive">
                    {t(
                      'svn.install',
                      'SVN 1.10 or later is unavailable. Set the executable path, then refresh.'
                    )}
                  </span>
                )}
                <Button
                  variant="link"
                  size="inlineText"
                  onClick={() => {
                    appStoreActions.openSettingsTarget({ pane: 'finch-tools', repoId: null })
                    appStoreActions.openSettingsPage()
                  }}
                >
                  {t('svn.tools', 'Tool settings')}
                </Button>
              </div>
              {board.clientError && (
                <p role="alert" className="break-all text-destructive">
                  {board.clientError}
                </p>
              )}
              {board.storageError && (
                <p role="alert" className="break-all text-destructive">
                  {board.storageError}
                </p>
              )}
              {connections?.some((item) => item.temporary) && (
                <p role="alert" className="text-destructive">
                  {t(
                    'svn.temporary',
                    'Temporary connections and their watched directories are available only until you quit.'
                  )}
                </p>
              )}
            </RailPageNotice>
          )}
          {!projects && loading && (
            <DelayedLoadingStatus
              className="rail-page-row-gutter py-4"
              label={t('svn.loading', 'Loading…')}
            />
          )}
          {projects && connections && (
            <div className="flex min-h-0 flex-1 border-t @max-[48rem]/rail-page:flex-col">
              {connection && (
                <ConnectionList
                  connections={connections}
                  projects={projects}
                  busy={busy}
                  latest={latest}
                  selected={
                    form === 'add'
                      ? undefined
                      : project
                        ? { kind: 'project', id: project.id }
                        : { kind: 'connection', id: connection.id }
                  }
                  onSelect={select}
                />
              )}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {form || !connection ? (
                  <ProjectSettings
                    key={form === 'edit' ? connection?.id : 'add'}
                    connection={form === 'edit' ? connection : undefined}
                    project={form === 'edit' ? project : undefined}
                    installed={installed}
                    busy={busy}
                    setBusy={setBusy}
                    onClose={connection ? () => setForm(undefined) : close}
                    onSaved={(id) => reload(id ? { kind: 'connection', id } : undefined)}
                  />
                ) : (
                  installed &&
                  (project ? (
                    <ProjectHistory
                      key={`${project.id}:${selection}`}
                      id={project.id}
                      refresh={selection}
                      onLatest={updateLatest}
                    />
                  ) : (
                    <DirectoryBrowser
                      key={connection.id}
                      connectionId={connection.id}
                      refresh={selection}
                      busy={busy}
                      setBusy={setBusy}
                      onSaved={(id) => reload({ kind: 'project', id })}
                    />
                  ))
                )}
              </div>
            </div>
          )}
        </>
      )}
    </RailPage>
  )
}
