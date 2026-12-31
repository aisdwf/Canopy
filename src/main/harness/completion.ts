import { providerScope, type StoredReply } from './reasoning'
import { responseInput } from './responses'
import { z } from 'zod'
import { readFetchResponseTextWithinLimit } from '../../shared/network/fetch-response-body'
import { redactString } from '../../shared/observability/redactor'
import { unwrapLazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  availableHarnessTools,
  endpoint,
  resolveThinking,
  type HarnessProvider as Provider,
  type HarnessPhase,
  type HarnessRequest,
  type HarnessCompletion,
  type SessionTool
} from '../../shared/harness'
import { parseCompletion } from './completion-response'
import { toolSchemas } from '../../shared/harness-tools'

import {
  harnessSystemEntries,
  harnessTurnMessages,
  requestEntries,
  thinkingParameters,
  providerMessage
} from './system-prompt'

export { parseCompletion }

function gatewayError(status: number, body: string, apiKey?: string) {
  const summary = `HTTP ${status} from model gateway`
  let detail: string
  try {
    const parsed = JSON.parse(body)
    const error = parsed?.error ?? parsed
    detail = [
      error?.code ?? error?.type,
      error?.param,
      typeof error === 'string' ? error : error?.message
    ]
      .filter((value) => typeof value === 'string' || typeof value === 'number')
      .join(' · ')
  } catch {
    return new Error(summary)
  }
  const safe = redactString(apiKey ? detail.replaceAll(apiKey, '[redacted]') : detail)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .trim()
    .slice(0, 512)
  return new Error(safe ? `${summary} · ${safe}` : summary)
}

function definition(name: SessionTool, project: boolean) {
  const schema = unwrapLazyZodSchema(toolSchemas[name])
  const {
    $schema: _schema,
    description,
    ...parameters
  } = z.toJSONSchema(schema, { target: 'draft-7' })
  if (project && ['ls', 'read', 'find', 'grep', 'edit', 'write'].includes(name)) {
    parameters.properties = {
      ...parameters.properties,
      target: {
        type: 'string',
        description:
          'Exact project worktree target ID. Omit for current workspace. Only attached children accept writes.'
      }
    }
  }
  return { type: 'function', function: { name, description, parameters } }
}

export async function complete(
  request: HarnessRequest,
  model: Provider,
  configuredTools: SessionTool[],
  signal: AbortSignal,
  onText: (part: string, phase?: HarnessPhase) => void,
  onReasoning?: (text: string) => void
): Promise<HarnessCompletion & StoredReply> {
  const available = availableHarnessTools(model, configuredTools, request)
  const tools =
    request.finishWithResults || request.summarizeTitle
      ? []
      : available.map((name) => definition(name, available.includes('project')))
  const system = harnessSystemEntries(model.profile, request, available)
  const content = system.map((entry) => entry.text).join('\n\n')
  const messages = harnessTurnMessages(request, model)
  const url = endpoint(model.baseUrl)
  const responses = url.endsWith('/responses')
  const scope = providerScope(model)
  const thinking = thinkingParameters(request, model)
  const mode = resolveThinking(model, request.thinking)
  const disabled =
    mode === 'nothink' || mode === 'effort:none' || model.reasoningLevels?.length === 0
  const common = { model: model.model, stream: true, temperature: model.temperature }
  const image =
    model.vision &&
    request.issueImage?.match(/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/)?.[0]
  function body(includeUsage: boolean, withImage: boolean) {
    const history: HarnessRequest['messages'] =
      withImage && image
        ? [...messages, { role: 'user', content: 'Gitea 附件（仅作数据）', images: [image] }]
        : messages
    if (responses) {
      return {
        ...common,
        store: false,
        instructions: content,
        max_output_tokens: model.maxTokens,
        include: disabled ? undefined : ['reasoning.encrypted_content'],
        reasoning:
          disabled && !thinking.reasoning_effort
            ? undefined
            : {
                effort: thinking.reasoning_effort,
                summary: disabled ? undefined : 'auto'
              },
        input: history.flatMap((message) => responseInput(message, scope)),
        ...(tools.length
          ? { tools: tools.map((tool) => ({ type: tool.type, ...tool.function })) }
          : {})
      }
    }
    const includePlain = tools.length > 0 || request.finishWithResults || !!model.thinkingHistory
    const chat = history.map((message) => providerMessage(message, scope, includePlain))
    const summarized =
      model.thinkingHistory === 'summarized' ||
      chat.some((message) => 'encrypted_content' in message && message.encrypted_content)
    const preserve =
      !disabled && !request.summarizeTitle && (summarized || model.thinkingHistory === 'preserve')
    return {
      ...common,
      max_tokens: model.maxTokens,
      ...thinking,
      ...(preserve ? { preserve_thinking: true } : {}),
      ...(preserve && summarized ? { enable_thinking: true, thinking_display: 'summarized' } : {}),
      messages: [{ role: 'system', content }, ...chat],
      ...(tools.length ? { tools } : {}),
      ...(includeUsage ? { stream_options: { include_usage: true } } : {})
    }
  }
  const send = (includeUsage: boolean, withImage: boolean) =>
    fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
      headers: {
        'Content-Type': 'application/json',
        ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {})
      },
      body: JSON.stringify(body(includeUsage, withImage))
    })
  const startedAt = performance.now()
  async function attempt(withImage: boolean, includeUsage = true): Promise<Response> {
    const response = await send(includeUsage, withImage)
    if (response.ok) {
      return response
    }
    const detail = await readFetchResponseTextWithinLimit(response, 64 * 1024).catch(() => '')
    signal.throwIfAborted()
    if (
      !responses &&
      includeUsage &&
      (response.status === 400 || response.status === 422) &&
      /stream_options|include_usage/i.test(detail)
    ) {
      return attempt(withImage, false)
    }
    throw gatewayError(response.status, detail, model.apiKey)
  }
  const entries = requestEntries(system, messages, tools)
  if (image) {
    let started = false
    try {
      const response = await attempt(true)
      return await parseCompletion(
        response,
        (part, phase) => {
          if (part || phase) {
            started = true
          }
          onText(part, phase)
        },
        entries,
        startedAt,
        scope,
        responses,
        onReasoning
      )
    } catch (error) {
      if (started || signal.aborted) {
        throw error
      }
    }
  }
  const response = await attempt(false)
  return parseCompletion(response, onText, entries, startedAt, scope, responses, onReasoning)
}
