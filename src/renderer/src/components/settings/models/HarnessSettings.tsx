import { runWithFinally } from '@/lib/run-with-finally'
import { AGENT_NAME } from '../../../../../shared/app-lifecycle/identity/app-identity'
import { createGatewayModel, syncGatewayModels, magpieUrl } from './gateway-models'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DelayedLoadingStatus } from '@/components/ui/DelayedLoadingStatus'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { catalogError, GatewayImport } from './GatewayImport'
import { useHarnessConfig } from './use-harness-config'
import { ModelOptions } from './ModelOptions'
import { errorMessage } from '../../../../../shared/errors/error-message'
import {
  harnessBaseUrl,
  type HarnessCapabilities,
  type HarnessInput,
  type HarnessGateway
} from '../../../../../shared/harness'

const modelDefaults = {
  contextWindow: undefined,
  reasoningLevels: undefined,
  thinkingHistory: undefined,
  toolCall: undefined,
  vision: undefined,
  profile: undefined,
  temperature: undefined,
  maxTokens: undefined,
  thinking: undefined,
  thinkingFormat: undefined
}

type Draft = HarnessInput['models'][number]

export function HarnessSettings(): React.JSX.Element {
  const t = useTranslate()
  const { saved, setSaved, error, setError } = useHarnessConfig()
  const [draft, setDraft] = useState<HarnessInput>()
  const [adding, setAdding] = useState(false)
  const config: HarnessInput | undefined = draft ?? saved
  const [selected, setSelected] = useState('')
  const [saving, setSaving] = useState(false)
  const [fetching, setFetching] = useState(false)
  const model = config?.models.find((item) => item.id === selected) ?? config?.models[0]
  function patch(values: Partial<Draft>): void {
    if (!model || !config) {
      return
    }
    setDraft({
      ...config,
      models: config.models.map((item) => (item.id === model.id ? { ...item, ...values } : item))
    })
  }
  async function save(next: HarnessInput, selectId: string): Promise<void> {
    if (saving) {
      return
    }
    setSaving(true)
    setError('')
    await runWithFinally(
      async () => {
        try {
          const result = await window.api.harness.save(next)
          setSaved(result)
          setDraft(undefined)
          setAdding(false)
          const index = next.models.findIndex((item) => item.id === selectId)
          setSelected(result.models[index]?.id ?? '')
          toast.success(t('myHarness.saved', '{{agent}} settings saved', { agent: AGENT_NAME }))
        } catch (reason) {
          setError(errorMessage(reason))
        }
      },
      () => {
        setSaving(false)
      }
    )
  }
  function add(
    gateway: HarnessGateway,
    names: string[],
    capabilities?: Record<string, HarnessCapabilities>
  ): void {
    if (!saved) {
      return
    }
    const additions = (names.length ? names : ['']).map((name) =>
      createGatewayModel(gateway, name, capabilities)
    )
    const next = { ...saved, models: [...saved.models, ...additions] }
    if (names.length) {
      void save(next, additions[0].id)
    } else {
      setDraft(next)
      setAdding(false)
      setSelected(additions[0].id)
      setError('')
    }
  }
  async function sync(target: 'magpie' | 'selected'): Promise<void> {
    if (!saved || fetching || saving || draft) {
      return
    }
    const local = target === 'magpie'
    const baseUrl = local ? magpieUrl : model?.baseUrl
    if (!baseUrl) {
      return
    }
    const source = local
      ? saved.models.find((item) => item.hasKey && harnessBaseUrl(item.baseUrl) === magpieUrl)
      : model
    const gateway = { baseUrl, keySourceId: source?.hasKey ? source.id : undefined }
    setError('')
    setFetching(true)
    await runWithFinally(
      async () => {
        try {
          const catalog = await window.api.harness.listModels({
            ...gateway,
            revision: saved.revision
          })
          if ('error' in catalog) {
            setError(catalogError(catalog, t))
            return
          }
          if (!catalog.models.length) {
            setError(
              t(
                'myHarness.empty',
                'The gateway returned no models. Check permissions or enter a model ID manually.'
              )
            )
            return
          }
          if (!local && model && !catalog.models.includes(model.model)) {
            setError(
              t(
                'myHarness.missingModel',
                'The gateway no longer lists this model. Add a model to choose a replacement.'
              )
            )
            return
          }
          const models = syncGatewayModels(
            saved.models,
            gateway,
            catalog,
            local ? undefined : model?.id
          )
          await save({ ...saved, models }, selected || models[0].id)
        } catch (reason) {
          setError(errorMessage(reason))
        }
      },
      () => {
        setFetching(false)
      }
    )
  }
  function cancel(): void {
    setDraft(undefined)
    setAdding(false)
    setError('')
  }
  return (
    <fieldset
      disabled={saving || fetching}
      className="@container/settings-section min-w-0 space-y-4 text-sm"
    >
      {saved && (adding || (!saved.models.length && !draft)) ? (
        <GatewayImport
          config={saved}
          onAdd={add}
          onCancel={cancel}
          onMagpie={() => void sync('magpie')}
        />
      ) : (
        config && (
          <SettingsGroup
            title={t('myHarness.settings', '{{agent}} models', { agent: AGENT_NAME })}
            action={
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!draft}
                  onClick={() => void sync('magpie')}
                >
                  {t('myHarness.magpie', 'Connect local Magpie')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!!draft}
                  onClick={() => setAdding(true)}
                >
                  {t('myHarness.addGateway', 'Add model')}
                </Button>
              </div>
            }
            wrapAction
          >
            <div className="space-y-4 py-4">
              <div className="flex flex-wrap items-center gap-2">
                {model && (
                  <Select value={model.id} onValueChange={setSelected}>
                    <SelectTrigger
                      className="min-w-0 flex-1 basis-48"
                      aria-label={t('myHarness.modelId', 'Model ID')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {config.models.map((item) => (
                        <SelectItem key={item.id} value={item.id}>
                          {item.displayName || item.model || t('myHarness.newModel', 'New model')} ·{' '}
                          {item.baseUrl}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                {model && model !== config.models[0] && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setDraft({
                        ...config,
                        models: [model, ...config.models.filter((item) => item !== model)]
                      })
                    }
                  >
                    {t('myHarness.makeDefault', 'Make default')}
                  </Button>
                )}
                {model && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive"
                    onClick={() => {
                      setDraft({
                        ...config,
                        models: config.models.filter((item) => item.id !== model.id)
                      })
                      setSelected('')
                    }}
                  >
                    {t('myHarness.remove', 'Remove')}
                  </Button>
                )}
              </div>
              {model && (
                <div key={model.id} className="space-y-3">
                  <label className="block space-y-1.5">
                    <span>{t('myHarness.displayName', 'Display name (optional)')}</span>
                    <Input
                      placeholder={model.model}
                      value={model.displayName ?? ''}
                      onChange={(e) => patch({ displayName: e.target.value })}
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span>{t('myHarness.baseUrl', 'Base URL')}</span>
                    <Input
                      variant="code"
                      placeholder="http://localhost:8000/v1"
                      value={model.baseUrl}
                      aria-invalid={Boolean(model.baseUrl && !harnessBaseUrl(model.baseUrl))}
                      onChange={(e) =>
                        patch({
                          baseUrl: e.target.value,
                          ...modelDefaults,
                          hasKey: false,
                          apiKey: '',
                          keySourceId: undefined
                        })
                      }
                    />
                  </label>
                  {model.baseUrl && !harnessBaseUrl(model.baseUrl) && (
                    <p role="alert" className="text-settings-detail text-destructive">
                      {t(
                        'myHarness.invalidUrl',
                        'Enter an HTTP(S) base URL without credentials, query or fragment.'
                      )}
                    </p>
                  )}
                  <div className="grid gap-3 @md/settings-section:grid-cols-2">
                    <label className="space-y-1.5">
                      <span>{t('myHarness.modelId', 'Model ID')}</span>
                      <Input
                        variant="code"
                        value={model.model}
                        onChange={(e) => patch({ model: e.target.value, ...modelDefaults })}
                      />
                    </label>
                    <label className="space-y-1.5">
                      <span>{t('myHarness.key', 'API key (optional)')}</span>
                      <Input
                        type="password"
                        autoComplete="new-password"
                        placeholder={
                          model.hasKey && model.apiKey === undefined
                            ? t('myHarness.kept', 'Saved · leave blank to keep')
                            : ''
                        }
                        value={model.apiKey ?? ''}
                        onChange={(e) =>
                          patch({ apiKey: e.target.value || (model.hasKey ? undefined : '') })
                        }
                      />
                    </label>
                  </div>
                  {model.hasKey && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => patch({ apiKey: '', hasKey: false, keySourceId: undefined })}
                    >
                      {t('myHarness.clearKey', 'Clear saved key')}
                    </Button>
                  )}
                  {!draft && (
                    <Button size="sm" variant="outline" onClick={() => void sync('selected')}>
                      {t('myHarness.refreshModel', 'Refresh model capabilities')}
                    </Button>
                  )}
                  <ModelOptions model={model} patch={patch} />
                </div>
              )}
              {draft && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    disabled={
                      saving ||
                      draft.models.some(
                        (item) => !item.model.trim() || !harnessBaseUrl(item.baseUrl)
                      )
                    }
                    onClick={() => void save(draft, selected)}
                  >
                    {t('myHarness.save', 'Save')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={cancel}>
                    {t('myHarness.cancel', 'Cancel')}
                  </Button>
                  {!model && (
                    <span className="text-settings-detail text-muted-foreground">
                      {t('myHarness.removeAll', 'Saving removes the last model.')}
                    </span>
                  )}
                </div>
              )}
            </div>
          </SettingsGroup>
        )
      )}
      {fetching && !saving && (
        <DelayedLoadingStatus label={t('myHarness.fetching', 'Fetching models…')} />
      )}
      {saving && <DelayedLoadingStatus label={t('myHarness.saving', 'Saving models…')} />}
      {error && (
        <p role="alert" className="pb-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}
