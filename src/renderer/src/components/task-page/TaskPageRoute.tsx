import { runWithFinally } from '@/lib/run-with-finally'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { useEffect, useState } from 'react'
import { ArrowLeft, ListChecks, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useMobilePageEscape } from '@/components/mobile/use-mobile-page-escape'
import { RailPage, RailPageNotice, RailPageScroll } from '@/components/rail-page/RailPage'
import {
  RailPageHeader,
  RailPageRefreshButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { GiteaConnection, GiteaSnapshot } from '../../../../shared/source-control/gitea-board'
import type { WorkflowIssue } from '../../../../shared/source-control/gitea-workflow'
import { GiteaBoard } from './gitea/GiteaBoard'
import { ConnectionForm, LocalTodos } from './gitea/BoardSettings'

const SvnPage = lazyWithPreload(() => import('./svn/SvnPage'))

export default function TaskPageRoute(): React.JSX.Element {
  const svn = useAppStoreKey('taskPageData', (data) => data.svnBoard)
  return svn ? <SvnPage.WithFallback fallback={null} /> : <GiteaPage />
}

function GiteaPage(): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<GiteaConnection>()
  const [snapshot, setSnapshot] = useState<GiteaSnapshot>()
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [settings, setSettings] = useState(false)
  const [todos, setTodos] = useState(false)
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState('')
  const modal = useAppStoreKey('activeModal')
  const detail = selected && !settings && snapshot?.issues.some((issue) => issue.id === selected)
  const back = () => setSelected('')
  const close = appStoreActions.closeTaskPage
  const web = isWebClientLocation()
  const title = t('myHarness.board.title', 'Gitea board')
  const settingsTitle = t('myHarness.board.connection', 'Connection')
  const todoTitle = t('myHarness.board.todos', 'To-dos')
  useMobilePageEscape(
    todos || modal !== 'none' ? null : settings ? () => setSettings(false) : detail ? back : close
  )

  useEffect(() => {
    if (web) {
      return
    }
    let cancelled = false
    let busy = false
    async function load() {
      if (busy) {
        return
      }
      busy = true
      setLoading(true)
      setFailed(false)
      await runWithFinally(
        async () => {
          try {
            const connection = await window.api.giteaBoard.status()
            if (cancelled) {
              return
            }
            setStatus(connection)
            const next = connection.configured ? await window.api.giteaBoard.load() : undefined
            if (!cancelled) {
              setSnapshot(next)
              setSelected((id) => (next?.issues.some((issue) => issue.id === id) ? id : ''))
            }
          } catch {
            if (!cancelled) {
              setFailed(true)
            }
          }
        },
        () => {
          busy = false
          if (!cancelled) {
            setLoading(false)
          }
        }
      )
    }
    const stop = installWindowVisibilityInterval({ run: () => void load(), intervalMs: 300_000 })
    return () => {
      cancelled = true
      stop()
    }
  }, [revision, web])

  function refresh() {
    setRevision((value) => value + 1)
  }
  function issueChanged(updated?: WorkflowIssue, commented = false) {
    if (updated) {
      setSnapshot((current) => {
        if (!current || current.scope !== snapshot?.scope) {
          return current
        }
        return {
          ...current,
          issues: current.issues.map((issue) =>
            issue.url === updated.url
              ? {
                  ...issue,
                  ...updated,
                  comments: issue.comments + Number(commented)
                }
              : issue
          )
        }
      })
    }
    refresh()
  }
  function changed() {
    back()
    setSnapshot(undefined)
    setStatus(undefined)
    setLoading(true)
    setSettings(false)
    refresh()
  }
  return (
    <RailPage as="main" aria-label={title}>
      <RailPageHeader
        title={
          detail ? (
            <Button size="sm" variant="ghost" onClick={back}>
              <ArrowLeft />
              {t('myHarness.board.back', 'Back to board')}
            </Button>
          ) : (
            title
          )
        }
        meta={snapshot && `@${snapshot.login}`}
        close={
          detail
            ? undefined
            : {
                label: t('myHarness.closeTasks', 'Close tasks'),
                tooltip: t('auto.components.skills.SkillsPage.closeTooltip', 'Close · Esc'),
                onClose: close
              }
        }
        actions={
          !web && (
            <>
              <RailPageRefreshButton
                label={t('myHarness.refresh', 'Refresh')}
                busy={loading}
                onRefresh={refresh}
              />
              <RailPageSecondaryButton
                label={todoTitle}
                aria-label={todoTitle}
                icon={<ListChecks />}
                onClick={() => setTodos(true)}
              />
              <RailPageSecondaryButton
                label={settingsTitle}
                aria-label={settingsTitle}
                icon={<Settings2 />}
                aria-pressed={settings}
                onClick={() => setSettings(!settings)}
              />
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
          {failed && (
            <RailPageNotice>
              <p role="alert" className="text-sm text-destructive">
                {t(
                  'myHarness.board.failed',
                  'Could not load Gitea. Check the connection, token and repository permissions, then refresh.'
                )}
              </p>
            </RailPageNotice>
          )}
          {settings || status?.configured === false || (failed && !snapshot) ? (
            <RailPageScroll className="scrollbar-sleek overflow-y-auto">
              <ConnectionForm
                key={status?.url}
                status={status}
                onChanged={changed}
                onBack={snapshot ? () => setSettings(false) : undefined}
              />
            </RailPageScroll>
          ) : snapshot ? (
            <GiteaBoard
              key={snapshot.scope}
              snapshot={snapshot}
              selected={selected}
              setSelected={setSelected}
              refresh={issueChanged}
            />
          ) : (
            <DelayedLoadingStatus
              className="rail-page-row-gutter py-6"
              label={t('myHarness.board.loading', 'Loading issues…')}
            />
          )}
          {todos && <LocalTodos onClose={() => setTodos(false)} />}
        </>
      )}
    </RailPage>
  )
}
