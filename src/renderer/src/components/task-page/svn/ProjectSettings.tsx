import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useRequiredField } from '@/components/ui/field-error'
import { RailPageScroll } from '@/components/rail-page/RailPage'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SvnConnection, SvnProject } from '../../../../../shared/source-control/svn-board'

export function ProjectSettings({
  connection,
  project,
  onClose,
  onSaved,
  installed,
  busy,
  setBusy
}: {
  connection?: SvnConnection
  project?: SvnProject
  onClose: () => void
  onSaved: (connectionId?: string) => void
  installed: boolean
  busy: boolean
  setBusy: (value: boolean) => void
}) {
  const t = useTranslate()
  const [url, setUrl] = useState(connection?.url ?? '')
  const [username, setUsername] = useState(connection?.username ?? '')
  const [password, setPassword] = useState('')
  const [forgetConnection, setForgetConnection] = useState(false)
  const removing = !!project || forgetConnection
  const [error, setError] = useState('')
  const urlField = useRequiredField(url)
  const removeLabel = project
    ? t('svn.remove', 'Stop watching')
    : t('svn.removeConnection', 'Remove connection')
  async function submit() {
    if (busy || (!removing && !urlField.validate())) {
      return
    }
    setError('')
    setBusy(true)
    await runWithFinally(save, () => setBusy(false))
  }
  async function save() {
    try {
      if (removing && connection) {
        if (project) {
          await window.api.svnBoard.remove(project.id)
          onSaved(connection.id)
        } else {
          await window.api.svnBoard.removeConnection(connection.id)
          onSaved()
        }
        return
      }
      const id = await window.api.svnBoard.connect({
        url,
        username,
        password,
        reuse: connection?.username === username.trim() && !password ? connection.id : undefined
      })
      onSaved(id)
    } catch (reason) {
      setError(errorMessage(reason))
    }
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
        {!removing && (
          <fieldset disabled={busy} className="space-y-3">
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
                {connection
                  ? t('svn.editHint', 'Changing the URL or username saves a separate connection.')
                  : t(
                      'svn.urlHint',
                      'Enter a repository or accessible directory URL. Add each repository separately if the server does not list them.'
                    )}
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
                {connection?.username
                  ? t('svn.keep', 'Leave blank to keep the password for this server and username.')
                  : t(
                      'svn.optional',
                      'Leave both fields blank to use the SVN client’s authentication.'
                    )}
              </p>
            </div>
          </fieldset>
        )}
        {connection && removing && (
          <div className="space-y-1">
            <p className="text-sm font-medium">
              {project
                ? t('svn.forget', 'Stop watching this directory?')
                : t(
                    'svn.forgetConnection',
                    'Remove this connection and all its watched directories?'
                  )}
            </p>
            <p className="text-xs break-all text-muted-foreground">
              {project?.url ?? connection.url}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-xs break-all text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {connection && !removing && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setForgetConnection(true)}
            >
              {removeLabel}
            </Button>
          )}
          <span className="flex-1" />
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => (forgetConnection ? setForgetConnection(false) : onClose())}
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
              ? removeLabel
              : busy
                ? t('svn.connecting', 'Connecting to SVN…')
                : t('svn.connect', 'Save and browse')}
          </Button>
        </div>
      </form>
    </RailPageScroll>
  )
}
