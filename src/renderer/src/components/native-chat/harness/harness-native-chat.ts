import type { HarnessConfig, HarnessMessage, HarnessModel } from '../../../../../shared/harness'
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
  label: string
): Pick<NativeChatStructuredComposerTransport, 'optionSnapshot' | 'optionsSurface'> {
  const choices =
    config?.models.map((item) => ({
      value: item.id,
      label: item.model,
      description: item.baseUrl
    })) ?? []
  const snapshot = (currentValue: string | undefined): SessionOptionDescriptor[] =>
    currentValue
      ? [
          {
            id: 'model',
            label,
            category: 'model',
            kind: { type: 'select', currentValue, choices },
            valueSource: 'applied',
            transport: 'agent-session',
            settable: !working
          }
        ]
      : []
  const optionSnapshot = snapshot(model?.id)
  return {
    optionSnapshot,
    optionsSurface: {
      getSnapshot: () => optionSnapshot,
      setOption: async (id, value) => {
        if (
          id === 'model' &&
          typeof value === 'string' &&
          !store.getState().running &&
          choices.some((item) => item.value === value)
        ) {
          store.setState({ modelId: value })
          return { snapshot: snapshot(value) }
        }
        return { snapshot: optionSnapshot }
      },
      invokeAction: async () => ({ snapshot: optionSnapshot }),
      subscribe: () => () => {}
    }
  }
}
