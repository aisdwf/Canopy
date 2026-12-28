import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useState } from 'react'
import { z } from 'zod'
import { GiteaIcon } from '@/components/icons/GiteaIcon'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import type { GiteaConnection } from '../../../../../shared/source-control/gitea-board'
import type { Preferences } from './board-model'
import { useBoardStorage } from './use-board-data'

export function ConnectionForm({
  status,
  onChanged,
  onBack
}: {
  status?: GiteaConnection
  onChanged: () => void
  onBack?: () => void
}) {
  const t = useTranslate()
  const [url, setUrl] = useState(status?.url.replace(/\/api\/v1$/i, '') ?? '')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(clear: boolean) {
    if (busy) {
      return
    }
    setBusy(true)
    setError('')
    try {
      await (clear
        ? window.api.giteaBoard.disconnect()
        : window.api.giteaBoard.connect(url.trim(), token.trim()))
      setToken('')
      onChanged()
    } catch (err) {
      setError(
        String(err).includes('secure storage unavailable')
          ? t(
              'myHarness.board.secure',
              'Secure storage is unavailable. Unlock the system keychain and retry.'
            )
          : t(
              'myHarness.board.connectFailed',
              'Could not save the connection. Check the server URL and token.'
            )
      )
      setBusy(false)
    }
  }
  return (
    <form
      className="mx-auto flex w-full max-w-md flex-col gap-4 px-6 py-10 text-sm"
      onSubmit={(e) => {
        e.preventDefault()
        void submit(false)
      }}
    >
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <GiteaIcon className="size-5" />
        {t('myHarness.board.connect', 'Connect to Gitea')}
      </h2>
      <p className="text-sm text-muted-foreground">
        {t(
          'myHarness.board.summary',
          'Track issues assigned to you or created by you. Choose how long completed issues appear on the board.'
        )}
      </p>
      <label className="space-y-2">
        <span>{t('settings.integrations.gitea.serverUrlLabel', 'Gitea server URL')}</span>
        <Input
          type="url"
          required
          variant="code"
          placeholder="http://gitea.intranet:3000"
          disabled={busy}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
      </label>
      <label className="space-y-2">
        <span>Gitea Token</span>
        <Input
          type="password"
          autoComplete="new-password"
          required
          disabled={busy}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </label>
      {status?.configured && (
        <p className="text-xs text-muted-foreground">
          {status.saved
            ? t(
                'myHarness.board.saved',
                'A token is saved on this device. Enter a new token to replace it.'
              )
            : t(
                'myHarness.board.env',
                'Using the Gitea connection from Canopy and ORCA_GITEA_TOKEN.'
              )}
        </p>
      )}
      {error && (
        <p className="text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || !url.trim() || !token.trim()}>
          {busy
            ? t('myHarness.board.saving', 'Saving…')
            : t('myHarness.board.verify', 'Verify and save')}
        </Button>
        {onBack && (
          <Button type="button" size="sm" variant="ghost" onClick={onBack} disabled={busy}>
            {t('myHarness.board.back', 'Back to board')}
          </Button>
        )}
        {(status?.saved || !status) && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => void submit(true)}
          >
            {t('myHarness.board.clear', 'Remove saved token')}
          </Button>
        )}
      </div>
    </form>
  )
}

export function BoardPreferences({
  scope,
  prefs,
  repositories,
  onSave,
  onClose
}: {
  scope: string
  prefs: Preferences
  repositories: string[]
  onSave: (next: Preferences) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const [repos, setRepos] = useState(prefs.repos)
  const [choices, setChoices] = useState([...new Set([...repositories, ...repos])].sort())
  const [query, setQuery] = useState('')
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  async function load() {
    setBusy(true)
    setFailed(false)
    try {
      const available = await window.api.giteaBoard.repos(scope)
      setChoices([...new Set([...choices, ...available])].sort())
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const search = t('myHarness.board.findRepo', 'Find repository')
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent aria-describedby={undefined} className="w-full">
        <SheetHeader>
          <SheetTitle>{t('myHarness.board.options', 'Board settings')}</SheetTitle>
        </SheetHeader>
        <form
          className="scrollbar-sleek flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-5 text-sm"
          onSubmit={(e) => {
            e.preventDefault()
            const values = new FormData(e.currentTarget)
            onSave({
              ...prefs,
              repos,
              doneLabels: String(values.get('doneLabels'))
                .split(/[\n,，]/)
                .map((name) => name.trim())
                .filter(Boolean),
              days: [0, 1, 2].map((i) => Number(values.get(`P${i}`))),
              staleDays: Number(values.get('stale'))
            })
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-1">
            <h3 className="font-medium">{t('myHarness.board.follow', 'Follow repositories')}</h3>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void load()}
            >
              {t('myHarness.board.allReposLoad', 'Load repository list')}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('myHarness.board.repoHint', 'Leave all unchecked to include every repository.')}
          </p>
          {failed && (
            <p role="alert" className="text-destructive">
              {t(
                'myHarness.board.repoError',
                'Could not load repositories. Check repository access and retry.'
              )}
            </p>
          )}
          <div className="flex items-center gap-2">
            <Input
              type="search"
              density="compact"
              placeholder={search}
              aria-label={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={!repos.length}
              onClick={() => setRepos([])}
            >
              {t('myHarness.board.resetRepos', 'Clear selection')} ({repos.length})
            </Button>
          </div>
          <div className="scrollbar-sleek max-h-64 shrink-0 overflow-y-auto">
            {choices
              .filter((name) => name.toLowerCase().includes(query.toLowerCase()))
              .map((name) => (
                <label
                  key={name}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
                >
                  <Checkbox
                    checked={repos.includes(name)}
                    onCheckedChange={(checked) =>
                      setRepos(checked ? [...repos, name] : repos.filter((repo) => repo !== name))
                    }
                  />
                  <span className="wrap-anywhere">{name}</span>
                </label>
              ))}
          </div>
          <label className="space-y-2 border-t pt-4">
            <span className="font-medium">
              {t('myHarness.board.doneLabels', 'Completion labels')}
            </span>
            <span className="block text-xs text-muted-foreground">
              {t(
                'myHarness.board.doneHint',
                'A closed issue is done if any label matches. Other closed issues stay in retesting. Enter one label per line or leave blank to count all closed issues as done.'
              )}
            </span>
            <Textarea name="doneLabels" defaultValue={prefs.doneLabels.join('\n')} />
          </label>
          <h3 className="border-t pt-4 font-medium">
            {t('myHarness.board.sla', 'Days from creation when no due date is set')}
          </h3>
          <div className="grid grid-cols-3 gap-3">
            {prefs.days.map((days, i) => (
              <label key={i}>
                P{i}
                <Input
                  type="number"
                  min={1}
                  max={365}
                  name={`P${i}`}
                  required
                  defaultValue={days}
                />
              </label>
            ))}
          </div>
          <label>
            {t('myHarness.board.staleDays', 'Days since my last activity before a reminder')}
            <Input
              type="number"
              name="stale"
              min={1}
              max={365}
              required
              defaultValue={prefs.staleDays}
            />
          </label>
          <Button type="submit" size="sm" className="self-start">
            {t('myHarness.board.save', 'Save')}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  )
}

const todosSchema = z.array(z.object({ id: z.string(), text: z.string(), done: z.boolean() }))
export function LocalTodos({ onClose }: { onClose: () => void }) {
  const t = useTranslate()
  const { value: todos, save, failed } = useBoardStorage('gitea-board:todos', todosSchema, [])
  const [draft, setDraft] = useState('')
  const add = t('myHarness.board.add', 'Add to-do')
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <SheetContent className="w-full" aria-describedby={undefined}>
        <SheetHeader>
          <SheetTitle>{t('myHarness.board.localTodos', 'Local to-dos')}</SheetTitle>
        </SheetHeader>
        <form
          className="flex items-center gap-2 px-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (
              draft.trim() &&
              save([
                ...todos,
                { id: createNonSecureContextUuid(), text: draft.trim(), done: false }
              ])
            ) {
              setDraft('')
            }
          }}
        >
          <Input
            value={draft}
            aria-label={add}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button size="sm" disabled={!draft.trim()}>
            {add}
          </Button>
        </form>
        {failed && (
          <p role="alert" className="p-4 text-sm text-destructive">
            {t('myHarness.board.localError', 'Could not save changes on this device.')}
          </p>
        )}
        <div className="scrollbar-sleek divide-y overflow-y-auto p-4">
          {todos.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-2 py-2">
              <label className="flex items-center gap-2 text-sm wrap-anywhere">
                <Checkbox
                  checked={item.done}
                  onCheckedChange={() =>
                    save(
                      todos.map((row) => (row.id === item.id ? { ...row, done: !row.done } : row))
                    )
                  }
                />
                <span className={item.done ? 'text-muted-foreground line-through' : ''}>
                  {item.text}
                </span>
              </label>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => save(todos.filter((row) => row.id !== item.id))}
              >
                {t('myHarness.board.remove', 'Remove')}
              </Button>
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}
