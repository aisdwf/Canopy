import { useCallback, useEffect, useEffectEvent, useState } from 'react'
import { Plus, Settings2 } from 'lucide-react'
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
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { mapWithConcurrency } from '../../../../../shared/concurrency/map-with-concurrency'
import type { SvnBoardState, SvnRevision } from '../../../../../shared/source-control/svn-board'
import { ProjectSettings } from './ProjectSettings'
import { ProjectHistory } from './ProjectHistory'

export default function SvnPage() {
  const t = useTranslate()
  const title = t('svn.board', 'SVN board')
  const add = t('svn.watch', 'Add connection')
  const settings = t('svn.configure', 'Manage directories')
  const close = appStoreActions.closeTaskPage
  const web = isWebClientLocation()
  const entry = useAppStoreKey('taskPageData')
  const [board, setBoard] = useState<SvnBoardState>()
  const projects = board?.projects
  const client = board?.client
  const installed = !!client
  const [latest, setLatest] = useState<Record<string, SvnRevision | null | 'error'>>({})
  const updateLatest = useCallback((id: string, value: SvnRevision | null | 'error') => {
    setLatest((old) => ({ ...old, [id]: value }))
  }, [])
  const [selection, setSelection] = useState(0)
  const [selected, setSelected] = useState<string>()
  const [form, setForm] = useState<'add' | 'edit'>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(false)
  const project = projects?.find((item) => item.id === selected) ?? projects?.[0]
  const currentId = useEffectEvent(() => project?.id)
  useMobilePageEscape(form ? () => setForm(undefined) : close)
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
        meta={form ? undefined : project?.url}
        metaTitle={project?.url}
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
                onRefresh={() => setRefresh((n) => n + 1)}
              />
              {project && !form && (
                <RailPageSecondaryButton
                  icon={<Settings2 />}
                  label={settings}
                  aria-label={settings}
                  onClick={() => setForm('edit')}
                />
              )}
              {project && !form && (
                <RailPagePrimaryButton
                  icon={<Plus />}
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
              {projects?.some((item) => item.temporary) && (
                <p role="alert" className="text-destructive">
                  {t(
                    'svn.temporary',
                    'Secure storage failed. Temporary directories are tracked only until you quit.'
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
          {projects &&
            (form || !project ? (
              <ProjectSettings
                key={form === 'edit' ? project?.id : 'add'}
                project={form === 'edit' ? project : undefined}
                installed={installed}
                refresh={refresh}
                onClose={project ? () => setForm(undefined) : close}
                onSaved={(id) => {
                  setSelected(id)
                  setForm(undefined)
                  setBoard(undefined)
                  setRefresh((n) => n + 1)
                }}
              />
            ) : (
              <div className="flex min-h-0 flex-1 border-t @max-[48rem]/rail-page:flex-col">
                <nav
                  className="scrollbar-sleek flex w-52 shrink-0 flex-col gap-1 overflow-auto border-r p-2 @max-[48rem]/rail-page:w-full @max-[48rem]/rail-page:flex-row @max-[48rem]/rail-page:border-r-0 @max-[48rem]/rail-page:border-b"
                  aria-label={t('svn.projects', 'Watched directories')}
                >
                  {projects.map((item) => {
                    const head = latest[item.id]
                    return (
                      <Button
                        key={item.id}
                        size="inlineInherit"
                        variant="ghost-inset"
                        className="shrink-0 @max-[48rem]/rail-page:max-w-60"
                        title={item.url}
                        data-current={project.id === item.id}
                        aria-pressed={project.id === item.id}
                        onClick={() => {
                          setSelected(item.id)
                          setSelection((n) => n + 1)
                        }}
                      >
                        <span
                          data-current={project.id === item.id}
                          className="flex w-full min-w-0 flex-col items-start gap-0.5 rounded-md px-3 py-2 text-sm data-[current=true]:bg-accent"
                        >
                          <span className="max-w-full truncate">
                            {item.name}
                            {item.temporary && ` · ${t('svn.session', 'Temporary')}`}
                          </span>
                          <span className="max-w-full truncate text-xs font-normal text-muted-foreground">
                            {item.url.replace(/^\w+:\/\//, '')}
                          </span>
                          <span className="max-w-full truncate text-xs font-normal text-muted-foreground">
                            {head === 'error'
                              ? t('svn.failed', 'History unavailable')
                              : head
                                ? `r${head.revision} · ${head.message}`
                                : head === null
                                  ? t('svn.noLog', 'No revisions found.')
                                  : null}
                          </span>
                        </span>
                      </Button>
                    )
                  })}
                </nav>
                {installed && (
                  <ProjectHistory
                    key={`${project.id}:${selection}`}
                    id={project.id}
                    refresh={selection}
                    onLatest={updateLatest}
                  />
                )}
              </div>
            ))}
        </>
      )}
    </RailPage>
  )
}
