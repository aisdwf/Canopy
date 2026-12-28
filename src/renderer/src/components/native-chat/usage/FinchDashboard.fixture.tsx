import { defineFixture } from '../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { FinchDashboard } from './FinchDashboard'
import type { HarnessStep } from '../../../../../shared/harness-history'
import type { HarnessMessage } from '../../../../../shared/harness'

const messages: HarnessMessage[] = []
const steps: HarnessStep[] = []
let turn = 0
for (let i = 0; i < 18; i++) {
  if (i % 3 === 0) {
    turn = messages.length
    messages.push({ role: 'user', content: 'Review the workspace and check the build.' })
  }
  const name = (['read', 'shell', 'grep', 'edit'] as const)[i % 4]
  const args = {
    read: { path: 'src/index.ts' },
    shell: { command: 'pnpm build' },
    grep: { query: 'loadConfig' },
    edit: { path: 'src/lib.ts' }
  }[name]
  const done = i % 3 === 2
  const text = 1000 + (i % 4) * 410
  const wait = 300 + (i % 5) * 280
  const inputTokens = 1800 + i * 1150
  steps.push({
    turn,
    end: messages.length,
    model: 'Finch · Demo',
    status: 'ok',
    elapsedMs: wait + text + 960,
    preparationMs: 50,
    firstTokenMs: wait,
    generationMs: text + 900,
    decode: { text, reasoning: 700, arguments: 200 },
    inputTokens,
    outputTokens: 132,
    cachedInputTokens: Math.floor(inputTokens * 0.76),
    windowTokens: 32768,
    header:
      i === 0
        ? [
            { kind: 'system', text: 'System instructions. '.repeat(145) },
            { kind: 'schema', text: 'Read file'.repeat(170) }
          ]
        : undefined,
    tools: done
      ? []
      : [
          {
            status: 'ok',
            elapsedMs: name === 'shell' ? 5200 : 330,
            approvalMs: name === 'shell' ? 1350 : 0
          }
        ]
  })
  if (done) {
    messages.push({ role: 'assistant', content: 'The build succeeded. '.repeat(120) })
  } else {
    messages.push(
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          { id: String(i), type: 'function', function: { name, arguments: JSON.stringify(args) } }
        ]
      },
      {
        role: 'tool',
        tool_call_id: String(i),
        content: 'Workspace file contents. '.repeat((i % 4) * 20 + 42)
      }
    )
  }
}
export const full = defineFixture({
  width: 1050,
  render: () => <FinchDashboard steps={steps} messages={messages} />,
  interact: async () => {
    await setRendererUiLanguage('zh')
  }
})
export const sidebar = defineFixture({
  width: 310,
  render: () => <FinchDashboard compact steps={steps} messages={messages} />,
  interact: async () => {
    await setRendererUiLanguage('zh')
  }
})
