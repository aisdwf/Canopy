import type { Translate } from '@/i18n/use-translate'
import type {
  HarnessConfig,
  HarnessMessage,
  HarnessModel,
  ThinkingMode
} from '../../../../../shared/harness'
import { thinkingChoices } from './thinking-choices'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../shared/native-chat/native-chat-types'
import type { SessionOptionDescriptor } from '../../../../../shared/native-chat/input/native-chat-session-options'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import type { NativeChatLiveSession } from '../session/terminal/read/native-chat-live-session-contract'
import type { createHarnessSession } from './harness-session'

function toolInput(args: string): unknown {
  try {
    return JSON.parse(args)
  } catch {
    return args
  }
}

function blocks(message: HarnessMessage): NativeChatBlock[] {
  if (message.role === 'tool') {
    return [
      {
        type: 'tool-result',
        callId: message.tool_call_id,
        output: message.content,
        isError: message.content.startsWith('Error: ')
      }
    ]
  }
  const result: NativeChatBlock[] = message.content ? [{ type: 'text', text: message.content }] : []
  if (message.role === 'assistant') {
    for (const call of message.tool_calls ?? []) {
      result.push({
        type: 'tool-call',
        name: call.function.name,
        callId: call.id,
        input: toolInput(call.function.arguments)
      })
    }
  }
  return result
}

export function harnessTranscript(
  sessionId: string,
  history: HarnessMessage[],
  partial: string,
  working: boolean
): NativeChatLiveSession {
  const rows: HarnessMessage[] = partial
    ? [...history, { role: 'assistant', content: partial }]
    : history
  return {
    agent: 'harness',
    sessionId,
    status: working ? 'working' : 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'exhausted',
    messages: rows.map((message, index): NativeChatMessage => ({
      id: `${sessionId}:${index}`,
      role: message.role,
      source: 'transcript',
      transcriptOrder: index,
      timestamp: null,
      blocks: blocks(message)
    }))
  }
}

export function harnessOptions(
  config: HarnessConfig | undefined,
  model: HarnessModel | undefined,
  store: ReturnType<typeof createHarnessSession>,
  working: boolean,
  thinking: ThinkingMode | undefined,
  t: Translate
): Pick<NativeChatStructuredComposerTransport, 'optionSnapshot' | 'optionsSurface'> {
  const choices =
    config?.models.map((item) => ({
      value: item.id,
      label: item.model,
      description: item.baseUrl
    })) ?? []
  const modes = thinkingChoices(t)
  function snapshot(
    selected: HarnessModel | undefined,
    override?: ThinkingMode
  ): SessionOptionDescriptor[] {
    if (!selected) {
      return []
    }
    return [
      {
        id: 'model',
        label: t('myHarness.modelId', 'Model ID'),
        category: 'model',
        kind: { type: 'select', currentValue: selected.id, choices },
        valueSource: 'applied',
        transport: 'agent-session',
        settable: !working
      },
      {
        id: 'thinking',
        label: t('myHarness.thinking', 'Thinking'),
        category: 'model_config',
        kind: {
          type: 'select',
          currentValue: override ?? selected.thinking ?? 'default',
          choices: modes
        },
        valueSource: 'applied',
        transport: 'agent-session',
        settable: !working
      }
    ]
  }
  const optionSnapshot = snapshot(model, thinking)
  return {
    optionSnapshot,
    optionsSurface: {
      getSnapshot: () => optionSnapshot,
      setOption: async (id, value) => {
        const state = store.getState()
        if (state.running || state.rewinding) {
          return { snapshot: optionSnapshot }
        }
        const selected = config?.models.find((item) => item.id === value)
        if (id === 'model' && selected && selected.id !== model?.id) {
          store.setState({ modelId: selected.id, thinking: undefined })
          return { snapshot: snapshot(selected) }
        }
        const mode = modes.find((item) => item.value === value)
        if (id === 'thinking' && model && mode) {
          store.setState({ modelId: model.id, thinking: mode.value })
          return { snapshot: snapshot(model, mode.value) }
        }
        return { snapshot: optionSnapshot }
      },
      invokeAction: async () => ({ snapshot: optionSnapshot }),
      subscribe: () => () => {}
    }
  }
}
