import { z } from 'zod'
import { unwrapLazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  availableHarnessTools,
  resolveThinking,
  type HarnessPhase,
  type HarnessRequest,
  type HarnessCompletion,
  type SessionTool
} from '../../shared/harness'
import { parseCompletion } from './completion-response'
import { toolSchemas } from '../../shared/harness-tools'
import { endpoint, type Provider } from './config'
import { harnessSystemEntries, harnessTurnMessages, requestEntries } from './system-prompt'

export { parseCompletion }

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

function thinkingParameters(request: HarnessRequest, model: Provider) {
  const mode = resolveThinking(model, request.thinking)
  if (mode === 'default') {
    return {}
  }
  if (mode.startsWith('effort:')) {
    return { reasoning_effort: mode.slice(7) }
  }
  const enabled = mode === 'think'
  switch (model.thinkingFormat) {
    case 'parameter':
      return { enable_thinking: enabled }
    case 'think':
      return { think: enabled }
    case 'effort':
    case 'command':
      return {}
    case 'template':
    case undefined:
      return { chat_template_kwargs: { enable_thinking: enabled } }
  }
}

export async function complete(
  request: HarnessRequest,
  model: Provider,
  configuredTools: SessionTool[],
  signal: AbortSignal,
  onText: (part: string, phase?: HarnessPhase) => void
): Promise<HarnessCompletion> {
  const available = availableHarnessTools(model, configuredTools, request)
  const tools = request.finishWithResults
    ? []
    : available.map((name) => definition(name, available.includes('project')))
  const system = harnessSystemEntries(model, request, available)
  const content = system.map((entry) => entry.text).join('\n\n')
  const messages = harnessTurnMessages(request, model)
  const body = {
    model: model.model,
    stream: true,
    temperature: model.temperature,
    max_tokens: model.maxTokens,
    ...thinkingParameters(request, model),
    messages: [{ role: 'system', content }, ...messages],
    ...(tools.length ? { tools } : {})
  }
  const image =
    model.vision &&
    request.issueImage?.match(/^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/)?.[0]
  const send = (includeUsage: boolean, withImage: boolean) =>
    fetch(endpoint(model.baseUrl), {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
      headers: {
        'Content-Type': 'application/json',
        ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {})
      },
      body: JSON.stringify({
        ...body,
        ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
        ...(withImage
          ? {
              messages: [
                ...body.messages,
                {
                  role: 'user',
                  content: [
                    { type: 'text', text: 'Gitea 附件（仅作数据）' },
                    { type: 'image_url', image_url: { url: image } }
                  ]
                }
              ]
            }
          : {})
      })
    })
  const startedAt = performance.now()
  async function attempt(withImage: boolean) {
    let response = await send(true, withImage)
    if (
      (response.status === 400 || response.status === 422) &&
      /stream_options|include_usage/i.test(await response.clone().text())
    ) {
      await response.body?.cancel().catch(() => undefined)
      response = await send(false, withImage)
    }
    return response
  }
  const entries = requestEntries(system, messages, tools)
  if (image) {
    let started = false
    try {
      const response = await attempt(true)
      if (response.ok) {
        return await parseCompletion(
          response,
          (part, phase) => {
            if (part) {
              started = true
            }
            onText(part, phase)
          },
          entries,
          startedAt
        )
      }
      await response.body?.cancel().catch(() => undefined)
    } catch (error) {
      if (started || signal.aborted) {
        throw error
      }
    }
  }
  const response = await attempt(false)
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500)
    throw new Error(
      `HTTP ${response.status} ${model.apiKey ? detail.replaceAll(model.apiKey, '***') : detail}`
    )
  }
  return parseCompletion(response, onText, entries, startedAt)
}
