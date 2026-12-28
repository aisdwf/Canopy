import { useEffect, useState } from 'react'
import { Plus, Settings2 } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useMobilePageEscape } from '@/components/mobile/use-mobile-page-escape'
import { RailPage, RailPageNotice, RailPageScroll } from '@/components/rail-page/RailPage'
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
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SvnProject } from '../../../../../shared/source-control/svn-board'
import { ProjectSettings } from './ProjectSettings'
import { ProjectHistory } from './ProjectHistory'

export default function SvnPage() {
  const t = useTranslate()
  const title = t('svn.board', 'SVN board')
  const add = t('svn.watch', 'Watch project')
  const settings = t('svn.configure', 'Project settings')
  const close = appStoreActions.closeTaskPage
  const web = isWebClientLocation()
  const [projects, setProjects] = useState<SvnProject[]>()
  const [installed, setInstalled] = useState<boolean>()
  const [selected, setSelected] = useState<string>()
  const [form, setForm] = useState<'add' | 'edit'>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loading, setLoading] = useState(false)
  const project = projects?.find((item) => item.id === selected) ?? projects?.[0]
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
        setInstalled(result.installed)
        setProjects(result.projects)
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
  }, [web, refresh])
  return (
    <RailPage as="main" aria-label={title}>
      <RailPageHeader
        title={title}
        meta={project?.url}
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
          {installed === false && (
            <RailPageNotice>
              <p role="alert" className="text-sm">
                {t(
                  'svn.install',
                  'Set a custom svn path in Tool settings, install Subversion command line tools (1.10 or later) and add svn to PATH, or use a build with bundled svn, then refresh.'
                )}
              </p>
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
              <RailPageScroll className="scrollbar-sleek overflow-y-auto">
                <ProjectSettings
                  key={form === 'edit' ? project?.id : 'add'}
                  project={form === 'edit' ? project : undefined}
                  projects={projects}
                  onClose={project ? () => setForm(undefined) : close}
                  onSaved={(id) => {
                    setSelected(id)
                    setForm(undefined)
                    setProjects(undefined)
                    setRefresh((n) => n + 1)
                  }}
                />
              </RailPageScroll>
            ) : (
              <div className="flex min-h-0 flex-1 border-t @max-[48rem]/rail-page:flex-col">
                <nav
                  className="scrollbar-sleek flex w-52 shrink-0 flex-col gap-1 overflow-auto border-r p-2 @max-[48rem]/rail-page:w-full @max-[48rem]/rail-page:flex-row @max-[48rem]/rail-page:border-r-0 @max-[48rem]/rail-page:border-b"
                  aria-label={t('svn.projects', 'Watched projects')}
                >
                  {projects.map((item) => (
                    <Button
                      key={item.id}
                      size="sm"
                      variant="ghost-inset"
                      className="h-auto shrink-0 flex-col items-start gap-0.5 py-2 data-[current=true]:bg-accent"
                      title={item.url}
                      data-current={project.id === item.id}
                      aria-pressed={project.id === item.id}
                      onClick={() => setSelected(item.id)}
                    >
                      <span className="max-w-full truncate">{item.name}</span>
                      <span className="max-w-full truncate text-xs font-normal text-muted-foreground">
                        {new URL(item.url).host}
                      </span>
                    </Button>
                  ))}
                </nav>
                {installed && <ProjectHistory key={project.id} id={project.id} refresh={refresh} />}
              </div>
            ))}
        </>
      )}
    </RailPage>
  )
}
