import { AGENT_NAME } from '../../../../../shared/app-lifecycle/identity/app-identity'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { errorMessage } from '../../../../../shared/errors/error-message'
import { harnessTools, thinkingFormats, type HarnessInput } from '../../../../../shared/harness'
import { thinkingChoices } from '../../native-chat/harness/thinking-choices'

type Draft = HarnessInput['models'][number]

const qwenProfileName = 'Qwen3.8-27B'
const thinkingFormatLabels = {
  template: 'chat_template_kwargs.enable_thinking',
  parameter: 'enable_thinking',
  think: 'think',
  command: '/think · /no_think'
}

export function HarnessSettings(): React.JSX.Element {
  const t = useTranslate()
  const [config, setConfig] = useState<HarnessInput>()
  const [selected, setSelected] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    let active = true
    void window.api.harness.load().then(
      (value) => {
        if (active) {
          setConfig(value)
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
    setConfig({
      ...config,
      models: config.models.map((item) => (item.id === model.id ? { ...item, ...values } : item))
    })
  }
  function add(): void {
    if (!config) {
      return
    }
    const id = createNonSecureContextUuid()
    setConfig({
      ...config,
      models: [
        ...config.models,
        {
          id,
          model: '',
          baseUrl: model?.baseUrl ?? '',
          hasKey: false,
          tools: harnessTools.filter((tool) => tool !== 'shell')
        }
      ]
    })
    setSelected(id)
  }
  async function save(): Promise<void> {
    if (!config || saving) {
      return
    }
    setSaving(true)
    setError('')
    try {
      setConfig(await window.api.harness.save(config))
      toast.success(t('myHarness.saved', '{{agent}} settings saved', { agent: AGENT_NAME }))
    } catch (reason) {
      setError(errorMessage(reason))
    } finally {
      setSaving(false)
    }
  }
  return (
    <SettingsGroup
      id="harness"
      title={AGENT_NAME}
      description={t(
        'myHarness.protocol',
        'OpenAI-compatible Chat Completions. The first model is used for new chats.'
      )}
    >
      {config && (
        <fieldset disabled={saving} className="min-w-0 space-y-4 py-4 text-sm">
          <div className="flex items-center gap-2">
            {model && (
              <Select value={model.id} onValueChange={setSelected}>
                <SelectTrigger
                  className="min-w-0 flex-1"
                  aria-label={t('myHarness.modelId', 'Model ID')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {config.models.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.model || t('myHarness.newModel', 'New model')} · {item.baseUrl}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button size="sm" variant="outline" onClick={add}>
              {t('myHarness.add', 'Add model')}
            </Button>
            {model && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                onClick={() => {
                  setConfig({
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
                <span>{t('myHarness.baseUrl', 'Base URL')}</span>
                <Input
                  variant="code"
                  placeholder="http://localhost:8000/v1"
                  value={model.baseUrl}
                  onChange={(e) =>
                    patch({
                      baseUrl: e.target.value,
                      ...(model.hasKey || model.apiKey ? { hasKey: false, apiKey: '' } : {})
                    })
                  }
                />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1.5">
                  <span>{t('myHarness.modelId', 'Model ID')}</span>
                  <Input
                    variant="code"
                    value={model.model}
                    onChange={(e) => patch({ model: e.target.value })}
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
                    onChange={(e) => patch({ apiKey: e.target.value || undefined })}
                  />
                </label>
              </div>
              {model.hasKey && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => patch({ apiKey: '', hasKey: false })}
                >
                  {t('myHarness.clearKey', 'Clear saved key')}
                </Button>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span>{t('myHarness.profile', 'Harness profile')}</span>
                  <Select
                    value={model.profile ?? 'auto'}
                    onValueChange={(profile: NonNullable<Draft['profile']>) => patch({ profile })}
                  >
                    <SelectTrigger
                      className="w-full"
                      aria-label={t('myHarness.profile', 'Harness profile')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">
                        {t('myHarness.auto', 'Detect by model ID')}
                      </SelectItem>
                      <SelectItem value="qwen38">{qwenProfileName}</SelectItem>
                      <SelectItem value="standard">
                        {t('myHarness.standard', 'Standard')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <span>{t('myHarness.thinking', 'Thinking')}</span>
                  <Select
                    value={model.thinking ?? 'default'}
                    onValueChange={(thinking: NonNullable<Draft['thinking']>) =>
                      patch({ thinking })
                    }
                  >
                    <SelectTrigger
                      className="w-full"
                      aria-label={t('myHarness.thinking', 'Thinking')}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {thinkingChoices(t).map(({ value, label }) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <span>{t('myHarness.thinkingFormat', 'Thinking request format')}</span>
                <Select
                  value={model.thinkingFormat ?? 'template'}
                  onValueChange={(thinkingFormat: NonNullable<Draft['thinkingFormat']>) =>
                    patch({ thinkingFormat })
                  }
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label={t('myHarness.thinkingFormat', 'Thinking request format')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {thinkingFormats.map((format) => (
                      <SelectItem key={format} value={format}>
                        {thinkingFormatLabels[format]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-settings-detail text-muted-foreground">
                  {t(
                    'myHarness.thinkingHint',
                    'Server default omits the thinking parameter. Use chat_template_kwargs for vLLM or SGLang. Slash commands require a compatible chat template.'
                  )}
                </p>
              </div>
              <fieldset className="flex flex-wrap gap-4">
                <legend className="mb-2">{t('myHarness.tools', 'Enabled tools')}</legend>
                {harnessTools.map((tool) => (
                  <label key={tool} className="flex items-center gap-1.5 font-mono text-xs">
                    <Checkbox
                      checked={model.tools.includes(tool)}
                      onCheckedChange={(checked) =>
                        patch({
                          tools: checked
                            ? [...model.tools, tool]
                            : model.tools.filter((name) => name !== tool)
                        })
                      }
                    />
                    {tool}
                  </label>
                ))}
              </fieldset>
              <p className="text-settings-detail text-muted-foreground">
                {t(
                  'myHarness.policy',
                  'Use the permissions menu in each chat to choose which actions require approval. The selected model receives tool results and, when read is enabled, project instructions from AGENTS.md or AGENT.md.'
                )}
              </p>
            </div>
          )}
          <Button
            size="sm"
            disabled={
              saving || config.models.some((item) => !item.model.trim() || !item.baseUrl.trim())
            }
            onClick={() => void save()}
          >
            {t('myHarness.save', 'Save')}
          </Button>
        </fieldset>
      )}
      {error && (
        <p role="alert" className="pb-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </SettingsGroup>
  )
}
