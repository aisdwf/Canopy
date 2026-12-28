import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { harnessTools, thinkingFormats, type HarnessModel } from '../../../../../shared/harness'
import { NumberField } from '../form-controls/SettingsFormControls'
import { thinkingChoices } from '../../native-chat/harness/thinking-choices'

const qwenProfileName = 'Qwen3.8-27B'
const thinkingFormatLabels = {
  template: 'chat_template_kwargs.enable_thinking',
  parameter: 'enable_thinking',
  think: 'think',
  command: '/think · /no_think'
}

export function ModelOptions({
  model,
  patch
}: {
  model: HarnessModel
  patch: (values: Partial<HarnessModel>) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      <div>
        <NumberField
          label={t('myHarness.temperature', 'Temperature (0–2)')}
          min={0}
          max={2}
          step={0.1}
          value={model.temperature}
          placeholder={t('myHarness.thinkingDefault', 'Server default')}
          onChange={(temperature) => patch({ temperature })}
          onClear={() => patch({ temperature: undefined })}
        />
        <NumberField
          label={t('myHarness.maxTokens', 'Max output tokens (max_tokens)')}
          min={1}
          integer
          value={model.maxTokens}
          placeholder={t('myHarness.thinkingDefault', 'Server default')}
          onChange={(maxTokens) => patch({ maxTokens })}
          onClear={() => patch({ maxTokens: undefined })}
        />
        <NumberField
          label={t('myHarness.contextWindow', 'Context window (tokens)')}
          min={1}
          integer
          value={model.contextWindow}
          placeholder={t('myHarness.thinkingDefault', 'Server default')}
          onChange={(contextWindow) => patch({ contextWindow })}
          onClear={() => patch({ contextWindow: undefined })}
        />
      </div>
      <div className="grid gap-3 @md/settings-section:grid-cols-2">
        <div className="space-y-1.5">
          <span>{t('myHarness.profile', 'Harness profile')}</span>
          <Select
            value={model.profile ?? 'auto'}
            onValueChange={(profile: NonNullable<HarnessModel['profile']>) => patch({ profile })}
          >
            <SelectTrigger
              className="w-full"
              aria-label={t('myHarness.profile', 'Harness profile')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">{t('myHarness.auto', 'Detect by model ID')}</SelectItem>
              <SelectItem value="qwen38">{qwenProfileName}</SelectItem>
              <SelectItem value="standard">{t('myHarness.standard', 'Standard')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <span>{t('myHarness.thinking', 'Thinking')}</span>
          <Select
            value={model.thinking ?? 'default'}
            onValueChange={(thinking: NonNullable<HarnessModel['thinking']>) => patch({ thinking })}
          >
            <SelectTrigger className="w-full" aria-label={t('myHarness.thinking', 'Thinking')}>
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
          onValueChange={(thinkingFormat: NonNullable<HarnessModel['thinkingFormat']>) =>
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
    </>
  )
}
