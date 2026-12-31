import type { Translate } from '@/i18n/use-translate'
import type {
  HarnessConfig,
  HarnessMessage,
  HarnessModel,
  ThinkingMode
} from '../../../../../shared/harness'
import { resolveThinking } from '../../../../../shared/harness'
import { thinkingChoices } from './thinking-choices'
import { harnessPermissionModes, type HarnessPermissionMode } from './harness-tools'
import { AGENT_CHAT_PERMISSION_MODE_OPTION_ID } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-mode-option-id'
import { allowedAgentPermission } from '../../../../../shared/agent-launch/permissions/agent-full-access-policy'
import {
  nativeChatPermissionModeLabel,
  nativeChatPermissionPickerTitle
} from '../session/options/controls/native-chat-permission-mode-labels'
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
  if (message.role === 'user') {
    for (const url of message.images ?? []) {
      result.push({ type: 'image-ref', url })
    }
  }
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
  working: boolean,
  timings: readonly NativeChatMessage['responseTiming'][],
  partialReasoning?: string
): NativeChatLiveSession {
  const rows: HarnessMessage[] =
    partial || partialReasoning
      ? [...history, { role: 'assistant', content: partial, reasoningText: partialReasoning }]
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
    messages: rows.flatMap((message, index): NativeChatMessage[] => {
      const row: NativeChatMessage = {
        id: `${sessionId}:${index}`,
        role: message.role,
        source: 'transcript',
        transcriptOrder: index * 2 + 1,
        timestamp: timings[index]?.finishedAt ?? null,
        responseTiming: timings[index],
        blocks: blocks(message)
      }
      if (message.role !== 'assistant' || !message.reasoningText) {
        return [row]
      }
      const thought: NativeChatMessage = {
        id: `${row.id}:reasoning`,
        role: 'reasoning',
        source: 'transcript',
        timestamp: null,
        transcriptOrder: index * 2,
        state: index < history.length || partial ? 'completed' : 'running',
        blocks: [{ type: 'text', text: message.reasoningText }]
      }
      return row.blocks.length ? [thought, row] : [thought]
    })
  }
}

export function harnessSettledTurns(
  sessionId: string,
  messages: HarnessMessage[],
  timings: readonly NativeChatMessage['responseTiming'][]
) {
  const settled = new Map<string, { startedAt: number; workedSeconds: number } | null>()
  let key: string | undefined
  for (const [index, message] of messages.entries()) {
    if (message.role === 'user') {
      key = `${sessionId}:${index}`
      settled.set(key, null)
    }
    const timing = timings[index]
    if (key && message.role === 'assistant' && !message.tool_calls?.length && timing) {
      settled.set(key, {
        startedAt: Math.max(0, (timing.finishedAt ?? 0) - timing.elapsedMs),
        workedSeconds: Math.floor(timing.elapsedMs / 1000)
      })
    }
  }
  return settled
}

export function harnessOptions(
  config: HarnessConfig | undefined,
  model: HarnessModel | undefined,
  store: ReturnType<typeof createHarnessSession>,
  working: boolean,
  thinking: ThinkingMode | undefined,
  permissionMode: HarnessPermissionMode,
  t: Translate
): Pick<NativeChatStructuredComposerTransport, 'optionSnapshot' | 'optionsSurface'> {
  const choices =
    config?.models.map((item) => ({
      value: item.id,
      label: item.displayName || item.model,
      description: item.displayName ? `${item.model} · ${item.baseUrl}` : item.baseUrl
    })) ?? []
  const permissions = harnessPermissionModes
    .filter((mode) => allowedAgentPermission(mode) === mode)
    .map((value) => ({ value, label: nativeChatPermissionModeLabel(value, t) }))
  function snapshot(
    selected: HarnessModel | undefined,
    override: ThinkingMode | undefined,
    permission: HarnessPermissionMode
  ): SessionOptionDescriptor[] {
    if (!choices.length) {
      return []
    }
    const modelOption: SessionOptionDescriptor = {
      id: 'model',
      label: t('myHarness.modelId', 'Model ID'),
      category: 'model',
      kind: {
        type: 'select',
        currentValue: selected?.id,
        choices,
        placeholder: t('myHarness.selectModel', 'Select a model')
      },
      valueSource: selected ? 'applied' : 'unknown',
      transport: 'agent-session',
      settable: !working
    }
    if (!selected) {
      return [modelOption]
    }
    const modes = thinkingChoices(t, selected)
    const options: SessionOptionDescriptor[] = [
      {
        id: AGENT_CHAT_PERMISSION_MODE_OPTION_ID,
        label: nativeChatPermissionPickerTitle(t),
        category: 'mode',
        kind: {
          type: 'select',
          currentValue: allowedAgentPermission(permission),
          choices: permissions
        },
        valueSource: 'applied',
        transport: 'agent-session',
        settable: !working
      },
      modelOption
    ]
    if (modes.length > 1) {
      options.push({
        id: 'thinking',
        label: t('myHarness.thinking', 'Thinking'),
        category: modes.some((mode) => mode.value.startsWith('effort:'))
          ? 'thought_level'
          : 'model_config',
        kind: {
          type: 'select',
          currentValue: resolveThinking(selected, override),
          choices: modes
        },
        valueSource: 'applied',
        transport: 'agent-session',
        settable: !working
      })
    }
    return options
  }
  const optionSnapshot = snapshot(model, thinking, permissionMode)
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
          store.setState({
            modelId: selected.id,
            thinking: undefined,
            permissionMode,
            snapshot: undefined
          })
          return { snapshot: snapshot(selected, undefined, permissionMode) }
        }
        if (!model) {
          return { snapshot: optionSnapshot }
        }
        const choice = permissions.find((item) => item.value === value)
        if (id === AGENT_CHAT_PERMISSION_MODE_OPTION_ID && choice) {
          const permission = allowedAgentPermission(choice.value)
          const override = state.modelId === model.id ? state.thinking : undefined
          store.setState({ modelId: model.id, permissionMode: permission, thinking: override })
          return { snapshot: snapshot(model, override, permission) }
        }
        const mode = thinkingChoices(t, model).find((item) => item.value === value)
        if (id === 'thinking' && mode) {
          const permission = state.modelId === model.id ? state.permissionMode : permissionMode
          store.setState({ modelId: model.id, thinking: mode.value, permissionMode: permission })
          return { snapshot: snapshot(model, mode.value, permission) }
        }
        return { snapshot: optionSnapshot }
      },
      invokeAction: async () => ({ snapshot: optionSnapshot }),
      subscribe: () => () => {}
    }
  }
}
