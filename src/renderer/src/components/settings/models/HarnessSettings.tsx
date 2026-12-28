import { AGENT_NAME } from '../../../../../shared/app-lifecycle/identity/app-identity'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useState } from 'react'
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
import { GatewayImport } from './GatewayImport'
import { ModelOptions } from './ModelOptions'
import { errorMessage } from '../../../../../shared/errors/error-message'
import {
  harnessBaseUrl,
  harnessTools,
  type HarnessConfig,
  type HarnessInput,
  type HarnessGateway
} from '../../../../../shared/harness'

type Draft = HarnessInput['models'][number]

export function HarnessSettings(): React.JSX.Element {
  const t = useTranslate()
  const [saved, setSaved] = useState<HarnessConfig>()
  const [draft, setDraft] = useState<HarnessInput>()
  const [adding, setAdding] = useState(false)
  const config: HarnessInput | undefined = draft ?? saved
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    void window.api.harness.load().then(
      (value) => {
        if (active) {
          setSaved(value)
        }
      },
      (reason) => setError(errorMessage(reason))
    )
    return () => {
      active = false
    }
  }, [])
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
    try {
      setSaved(await window.api.harness.save(next))
      setDraft(undefined)
      setAdding(false)
      setSelected(selectId)
      toast.success(t('myHarness.saved', '{{agent}} settings saved', { agent: AGENT_NAME }))
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }
  function add(
    gateway: HarnessGateway,
    names: string[],
    contextWindows?: Record<string, number>
  ): void {
    if (!saved) {
      return
    }
    const additions = (names.length ? names : ['']).map((name) => ({
      ...gateway,
      id: createNonSecureContextUuid(),
      model: name,
      contextWindow:
        contextWindows && Object.hasOwn(contextWindows, name) ? contextWindows[name] : undefined,
      hasKey: Boolean(gateway.keySourceId),
      tools: harnessTools.filter((tool) => tool !== 'shell')
    }))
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
  function cancel(): void {
    setDraft(undefined)
    setAdding(false)
    setError('')
  }
  return (
    <fieldset disabled={saving} className="@container/settings-section min-w-0 space-y-4 text-sm">
      {saved && (adding || (!saved.models.length && !draft)) ? (
        <GatewayImport config={saved} onAdd={add} onCancel={cancel} />
      ) : (
        config && (
          <SettingsGroup
            title={t('myHarness.settings', '{{agent}} models and tools', { agent: AGENT_NAME })}
            action={
              <Button
                size="sm"
                variant="outline"
                disabled={!!draft}
                onClick={() => setAdding(true)}
              >
                {t('myHarness.addGateway', 'Add model · Magpie / OpenAI')}
              </Button>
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
                          contextWindow: undefined,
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
                        onChange={(e) => patch({ model: e.target.value, contextWindow: undefined })}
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
      {saving && <DelayedLoadingStatus label={t('myHarness.saving', 'Saving models…')} />}
      {error && (
        <p role="alert" className="pb-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  )
}
