import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useRequiredField } from '@/components/ui/field-error'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SvnBrowser, SvnProject } from '../../../../../shared/source-control/svn-board'
import { DirectoryBrowser } from './DirectoryBrowser'

export function ProjectSettings({
  project,
  onClose,
  onSaved,
  installed,
  refresh
}: {
  project?: SvnProject
  onClose: () => void
  onSaved: (id?: string) => void
  installed: boolean
  refresh: number
}) {
  const t = useTranslate()
  const [url, setUrl] = useState(project?.connectionUrl ?? project?.url ?? '')
  const [username, setUsername] = useState(project?.username ?? '')
  const [password, setPassword] = useState('')
  const [browser, setBrowser] = useState<SvnBrowser>()
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const urlField = useRequiredField(url)
  const connected = useRef<string | undefined>(undefined)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (connected.current) {
        void window.api.svnBoard.disconnect(connected.current)
      }
    }
  }, [])
  async function submit() {
    if (busy || (!removing && !urlField.validate())) {
      return
    }
    setError('')
    setBusy(true)
    try {
      if (removing && project) {
        await window.api.svnBoard.remove(project.id)
        onSaved()
        return
      }
      const next = await window.api.svnBoard.connect({
        url,
        username,
        password,
        reuse: project?.username === username && !password ? project.id : undefined
      })
      if (!mounted.current) {
        await window.api.svnBoard.disconnect(next.directory.id)
        return
      }
      connected.current = next.directory.id
      setBrowser(next)
    } catch (reason) {
      setError(errorMessage(reason))
    }
    setBusy(false)
  }
  if (browser) {
    return (
      <DirectoryBrowser
        browser={browser}
        refresh={refresh}
        onSaved={onSaved}
        onBack={() => {
          void window.api.svnBoard.disconnect(browser.directory.id)
          connected.current = undefined
          setBrowser(undefined)
        }}
      />
    )
  }
  return (
    <RailPageScroll className="scrollbar-sleek overflow-y-auto">
      <form
        className="rail-page-row-gutter max-w-xl space-y-4 py-5"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset disabled={busy || removing} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="svn-url">{t('svn.url', 'SVN URL')}</Label>
            <Input
              id="svn-url"
              variant="code"
              spellCheck={false}
              value={url}
              placeholder={t('svn.urlExample', 'https://svn.example.com/svn/project')}
              onChange={(event) => setUrl(event.target.value)}
              {...urlField.props}
            />
            {urlField.hint}
            <p className="text-xs text-muted-foreground">
              {t('svn.urlHint', 'Enter a repository or any directory you can access.')}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="svn-user">{t('svn.username', 'Username')}</Label>
            <Input
              id="svn-user"
              autoComplete="off"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="svn-password">{t('svn.password', 'SVN password')}</Label>
            <Input
              id="svn-password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {project?.username
                ? t('svn.keep', 'Leave blank to keep the password for this server and username.')
                : t(
                    'svn.optional',
                    'Leave both fields blank to use the SVN client’s authentication.'
                  )}
            </p>
          </div>
        </fieldset>
        {project && (
          <p className="text-xs break-all text-muted-foreground">
            {removing
              ? t('svn.forget', 'Stop watching this directory?')
              : t('svn.watching', 'Watching')}{' '}
            · {project.url}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs break-all text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {project && !removing && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setRemoving(true)}
            >
              {t('svn.remove', 'Stop watching')}
            </Button>
          )}
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => (removing ? setRemoving(false) : onClose())}
          >
            {t('svn.cancel', 'Cancel')}
          </Button>
          <Button
            type="submit"
            size="sm"
            variant={removing ? 'destructive' : 'default'}
            disabled={busy || (!installed && !removing)}
          >
            {removing
              ? t('svn.remove', 'Stop watching')
              : busy
                ? t('svn.connecting', 'Connecting to SVN…')
                : t('svn.connect', 'Connect to SVN')}
          </Button>
        </div>
      </form>
    </RailPageScroll>
  )
}
