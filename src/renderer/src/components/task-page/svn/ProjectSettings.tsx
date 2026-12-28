import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useRequiredField } from '@/components/ui/field-error'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SvnProject } from '../../../../../shared/source-control/svn-board'

export function ProjectSettings({
  project,
  projects,
  onClose,
  onSaved
}: {
  project?: SvnProject
  projects: SvnProject[]
  onClose: () => void
  onSaved: (id?: string) => void
}) {
  const t = useTranslate()
  const [name, setName] = useState(project?.name ?? '')
  const [url, setUrl] = useState(project?.url ?? '')
  const [username, setUsername] = useState(project?.username ?? '')
  const [password, setPassword] = useState('')
  const [reuse, setReuse] = useState('manual')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const nameField = useRequiredField(name)
  const urlField = useRequiredField(url)
  const accounts = projects.filter((item) => item.username && item.id !== project?.id)
  const account = accounts.find((item) => item.id === reuse)
  async function save() {
    if (busy) {
      return
    }
    if (!removing && (!nameField.validate() || !urlField.validate())) {
      return
    }
    setBusy(true)
    setError('')
    try {
      if (removing && project) {
        await window.api.svnBoard.remove(project.id)
        onSaved()
      } else {
        const saved = await window.api.svnBoard.save({
          id: project?.id,
          name,
          url,
          username: account?.username ?? username,
          password: account ? '' : password,
          reuse: account?.id
        })
        onSaved(saved.id)
      }
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="rail-page-row-gutter max-w-xl space-y-4 py-5"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <h2 className="text-sm font-medium">
        {project ? t('svn.configure', 'Project settings') : t('svn.watch', 'Watch project')}
      </h2>
      <fieldset disabled={busy || removing} className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="svn-name">{t('svn.name', 'Project name')}</Label>
          <Input
            id="svn-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            {...nameField.props}
          />
          {nameField.hint}
        </div>
        <div className="space-y-1">
          <Label htmlFor="svn-url">{t('svn.url', 'Repository or directory URL')}</Label>
          <Input
            id="svn-url"
            variant="code"
            spellCheck={false}
            value={url}
            placeholder="https://svn.example.com/project/client/trunk"
            onChange={(event) => setUrl(event.target.value)}
            {...urlField.props}
          />
          {urlField.hint}
        </div>
        {accounts.length > 0 && (
          <div className="space-y-1">
            <Label htmlFor="svn-account">{t('svn.auth', 'Authentication')}</Label>
            <Select value={reuse} onValueChange={setReuse} disabled={busy || removing}>
              <SelectTrigger id="svn-account" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">{t('svn.manual', 'Project credentials')}</SelectItem>
                {accounts.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name} · {item.username} · {new URL(item.url).host}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        {!account && (
          <>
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
          </>
        )}
      </fieldset>
      {removing && (
        <p className="text-sm">
          {t('svn.forget', 'Remove this project and its saved credentials from the board?')}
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
          disabled={busy}
        >
          {busy
            ? t('svn.busy', 'Running SVN…')
            : removing
              ? t('svn.remove', 'Stop watching')
              : t('svn.save', 'Verify and save')}
        </Button>
      </div>
    </form>
  )
}
