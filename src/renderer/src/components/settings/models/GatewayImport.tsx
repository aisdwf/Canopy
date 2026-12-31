import { runWithFinally } from '@/lib/run-with-finally'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  harnessBaseUrl,
  type HarnessCatalog,
  type HarnessCapabilities,
  type HarnessConfig,
  type HarnessGateway
} from '../../../../../shared/harness'
import { SettingsGroup } from '../section-layout/SettingsGroup'

export function catalogError(
  result: Extract<HarnessCatalog, { error: string }>,
  t: Translate
): string {
  switch (result.error) {
    case 'invalidUrl':
      return t(
        'myHarness.invalidUrl',
        'Enter an HTTP(S) base URL without credentials, query or fragment.'
      )
    case 'credentials':
      return t('myHarness.credentials', 'Reopen settings to reload the saved gateway key.')
    case 'timeout':
      return t('myHarness.timeout', 'The gateway timed out. Retry or enter a model ID manually.')
    case 'format':
      return t(
        'myHarness.format',
        'Expected a model list with data[].id. You can enter a model ID manually.'
      )
    case 'http':
      return result.status === 401 || result.status === 403
        ? t('myHarness.auth', 'Access denied. Check the API key and model listing permissions.')
        : t('myHarness.http', 'HTTP {{status}}. Check the base URL or enter a model ID manually.', {
            status: result.status
          })
    case 'network':
      return t(
        'myHarness.network',
        'Cannot reach the gateway. Check the address and network, then retry.'
      )
  }
}

export function GatewayImport({
  config,
  onAdd,
  onCancel,
  onMagpie
}: {
  config: HarnessConfig
  onAdd: (
    gateway: HarnessGateway,
    models: string[],
    capabilities?: Record<string, HarnessCapabilities>
  ) => void
  onCancel: () => void
  onMagpie: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [gateway, setGateway] = useState<HarnessGateway>({ baseUrl: '' })
  const [catalog, setCatalog] = useState<HarnessCatalog>()
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const base = harnessBaseUrl(gateway.baseUrl)
  const saved = new Set(
    config.models
      .filter((model) => harnessBaseUrl(model.baseUrl) === base)
      .map((model) => model.model)
  )
  const sources = config.models.filter((model) => model.hasKey)
  const models = catalog && 'models' in catalog ? catalog.models : undefined
  const visible = models?.filter((id) => id.toLowerCase().includes(query.trim().toLowerCase()))
  function change(next: HarnessGateway): void {
    setGateway(next)
    setCatalog(undefined)
    setSelected([])
    setQuery('')
  }
  async function discover(): Promise<void> {
    change(gateway)
    setLoading(true)
    await runWithFinally(
      async () => {
        try {
          setCatalog(await window.api.harness.listModels({ ...gateway, revision: config.revision }))
        } catch {
          setCatalog({ error: 'network' })
        }
      },
      () => {
        setLoading(false)
      }
    )
  }
  return (
    <SettingsGroup
      title={t('myHarness.gateway', 'Add models from a gateway')}
      description={t(
        'myHarness.gatewayHint',
        'Connect local Magpie or enter a gateway URL including its API path (usually /v1).'
      )}
    >
      <fieldset disabled={loading} className="min-w-0 space-y-3 py-4 text-sm">
        <Button size="sm" variant="outline" onClick={onMagpie}>
          {t('myHarness.magpie', 'Connect local Magpie')}
        </Button>
        {sources.length > 0 && (
          <Select
            value={gateway.keySourceId ?? 'new'}
            onValueChange={(id) => {
              const source = sources.find((item) => item.id === id)
              change(source ? { baseUrl: source.baseUrl, keySourceId: source.id } : { baseUrl: '' })
            }}
          >
            <SelectTrigger
              className="w-full"
              aria-label={t('myHarness.source', 'Gateway credentials')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="new">
                {t('myHarness.newGateway', 'Enter gateway details')}
              </SelectItem>
              {sources.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {t('myHarness.reuse', 'Use saved key from {{name}}', {
                    name: item.displayName || item.model
                  })}{' '}
                  · {item.baseUrl}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="grid gap-3 @md/settings-section:grid-cols-2">
          <label className="min-w-0 space-y-1.5">
            <span>{t('myHarness.baseUrl', 'Base URL')}</span>
            <Input
              variant="code"
              placeholder="https://gateway.example/v1"
              value={gateway.baseUrl}
              aria-invalid={!!gateway.baseUrl && !base}
              onChange={(event) => change({ baseUrl: event.target.value })}
            />
          </label>
          <label className="min-w-0 space-y-1.5">
            <span>{t('myHarness.key', 'API key (optional)')}</span>
            <Input
              type="password"
              autoComplete="new-password"
              value={gateway.apiKey ?? ''}
              placeholder={
                gateway.keySourceId ? t('myHarness.kept', 'Saved · leave blank to keep') : ''
              }
              onChange={(event) => change({ ...gateway, apiKey: event.target.value || undefined })}
            />
          </label>
        </div>
        {gateway.baseUrl && !base && (
          <p role="alert" className="text-settings-detail text-destructive">
            {catalogError({ error: 'invalidUrl' }, t)}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={models?.length ? 'outline' : 'default'}
            disabled={!base}
            onClick={() => void discover()}
          >
            {t('myHarness.discover', 'Fetch models')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => onAdd(gateway, [])}>
            {t('myHarness.manual', 'Enter manually')}
          </Button>
          {config.models.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              {t('myHarness.cancel', 'Cancel')}
            </Button>
          )}
          {loading && <DelayedLoadingStatus label={t('myHarness.fetching', 'Fetching models…')} />}
        </div>
        {catalog && 'error' in catalog && (
          <p role="alert" className="text-settings-detail text-destructive">
            {catalogError(catalog, t)}
          </p>
        )}
        {models?.length === 0 && (
          <p role="status" className="text-settings-detail text-muted-foreground">
            {t(
              'myHarness.empty',
              'The gateway returned no models. Check permissions or enter a model ID manually.'
            )}
          </p>
        )}
        {models && models.length > 0 && (
          <>
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t('myHarness.search', 'Filter models')}
              placeholder={t('myHarness.search', 'Filter models')}
            />
            <div className="scrollbar-sleek max-h-64 overflow-y-auto">
              {visible?.map((id) => (
                <label
                  key={id}
                  className="flex min-h-9 items-center gap-2 rounded-md px-2 hover:bg-accent"
                >
                  <Checkbox
                    checked={saved.has(id) || selected.includes(id)}
                    disabled={saved.has(id)}
                    onCheckedChange={(checked) =>
                      setSelected((ids) =>
                        checked ? [...ids, id] : ids.filter((name) => name !== id)
                      )
                    }
                  />
                  <span className="min-w-0 font-mono text-xs wrap-anywhere">{id}</span>
                  {saved.has(id) && (
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                      {t('myHarness.alreadyAdded', 'Already added')}
                    </span>
                  )}
                </label>
              ))}
              {!visible?.length && (
                <p className="text-settings-detail text-muted-foreground">
                  {t('myHarness.noMatch', 'No matching models')}
                </p>
              )}
            </div>
            <Button
              size="sm"
              disabled={!selected.length}
              onClick={() =>
                onAdd(
                  gateway,
                  selected,
                  catalog && 'models' in catalog ? catalog.capabilities : undefined
                )
              }
            >
              {t('myHarness.import', 'Import and save ({{total}})', { total: selected.length })}
            </Button>
          </>
        )}
      </fieldset>
    </SettingsGroup>
  )
}
