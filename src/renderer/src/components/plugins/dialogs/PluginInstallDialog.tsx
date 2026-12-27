import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import type { PluginHostInstallSource } from '../../../../../preload/api/plugins/plugin-host-api'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../../ui/dialog'
import { Input } from '../../ui/input'
import { Label } from '../../ui/label'
import { parsePluginInstallSource } from '../presentation/plugin-install-source'
import { pluginInstallErrorMessage } from '../presentation/plugin-error-presentation'

type PluginInstallDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onInstall: (source: PluginHostInstallSource) => Promise<void>
}

export function PluginInstallDialog({
  open,
  onOpenChange,
  onInstall
}: PluginInstallDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [localPath, setLocalPath] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (): Promise<void> => {
    const parsed = parsePluginInstallSource('local-path', localPath)
    if (!parsed.ok || parsed.source.kind !== 'local-path') {
      setError(
        t(
          'auto.components.settings.PluginInstallDialog.localRequired',
          'Enter the plugin folder path.'
        )
      )
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onInstall(parsed.source)
    } catch (cause) {
      setError(pluginInstallErrorMessage(cause))
    } finally {
      setBusy(false)
    }
  }
  const dismiss = (): void => {
    if (!busy) {
      onOpenChange(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => (nextOpen ? onOpenChange(true) : dismiss())}>
      <DialogContent surface="security" scrollable className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t('auto.components.settings.PluginInstallDialog.title', 'Install plugin')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'auto.components.settings.PluginInstallDialog.description',
              'Nothing runs until you enable it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="plugin-local-path">
              {t('auto.components.settings.PluginInstallDialog.localLabel', 'Plugin folder path')}
            </Label>
            <Input
              id="plugin-local-path"
              className="font-mono text-xs"
              value={localPath}
              onChange={(event) => setLocalPath(event.target.value)}
              placeholder={t(
                'auto.components.settings.PluginInstallDialog.localPlaceholder',
                'Path to a plugin folder'
              )}
              spellCheck={false}
              aria-invalid={Boolean(error)}
              aria-describedby={error ? 'plugin-install-error' : undefined}
              autoFocus
            />
            <p className="text-xs leading-5 text-muted-foreground">
              {t(
                'auto.components.settings.PluginInstallDialog.localHelp',
                'The folder with orca-plugin.json'
              )}
            </p>
          </div>
          {error ? (
            <p id="plugin-install-error" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={dismiss}>
              {t('auto.components.settings.PluginInstallDialog.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" className="w-31" disabled={busy}>
              {busy ? <Loader2 className="animate-spin" /> : null}
              {busy
                ? t('auto.components.settings.PluginInstallDialog.installing', 'Installing…')
                : t('auto.components.settings.PluginInstallDialog.install', 'Install')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
