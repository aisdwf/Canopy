import { createParser } from 'eventsource-parser'
import { z } from 'zod'
import { lazyZodSchema, unwrapLazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  availableHarnessTools,
  type HarnessCall,
  type HarnessRequest,
  type HarnessReply,
  type SessionTool
} from '../../shared/harness'
import { toolSchemas } from '../../shared/harness-tools'
import { endpoint, type Provider } from './config'
import { harnessSystemPrompt, harnessTurnMessages } from './system-prompt'

function definition(name: SessionTool) {
  const schema = unwrapLazyZodSchema(toolSchemas[name])
  const {
    $schema: _schema,
    description,
    ...parameters
  } = z.toJSONSchema(schema, { target: 'draft-7' })
  return { type: 'function', function: { name, description, parameters } }
}

const frame = lazyZodSchema(() => {
  const message = z.object({
    content: z.string().nullish(),
    tool_calls: z
      .array(
        z.object({
          index: z.number().int().nonnegative().optional(),
          id: z.string().nullish(),
          function: z
            .object({ name: z.string().nullish(), arguments: z.string().nullish() })
            .optional()
        })
      )
      .nullish()
  })
  return z.object({
    error: z.object({ message: z.string() }).optional(),
    choices: z
      .array(
        z.object({
          delta: message.optional(),
          message: message.optional(),
          finish_reason: z.string().nullish()
        })
      )
      .optional()
  })
})

export async function parseCompletion(
  response: Response,
  onText: (part: string) => void
): Promise<HarnessReply> {
  let text = ''
  const calls = new Map<number, HarnessCall>()
  let done = false
  let finish: string | undefined
  function consume(value: unknown): void {
    const data = frame.parse(value)
    if (data.error) {
      throw new Error(data.error.message)
    }
    const choice = data.choices?.[0]
    if (!choice) {
      return
    }
    finish = choice.finish_reason ?? finish
    const delta = choice.delta ?? choice.message
    if (delta?.content) {
      text += delta.content
      onText(delta.content)
    }
    delta?.tool_calls?.forEach((part, i) => {
      const index = part.index ?? i
      const call: HarnessCall = calls.get(index) ?? {
        id: '',
        type: 'function',
        function: { name: '', arguments: '' }
      }
      if (part.id) {
        call.id = part.id
      }
      call.function.name += part.function?.name ?? ''
      call.function.arguments += part.function?.arguments ?? ''
      calls.set(index, call)
    })
  }
  if (response.headers.get('content-type')?.includes('application/json')) {
    consume(await response.json())
  } else {
    if (!response.body) {
      throw new Error('Model returned no body')
    }
    const parser = createParser({
      onEvent: ({ data }) => {
        if (data.trim() === '[DONE]') {
          done = true
        } else if (!done) {
          consume(JSON.parse(data))
        }
      }
    })
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    try {
      while (!done) {
        const chunk = await reader.read()
        if (chunk.done) {
          break
        }
        parser.feed(decoder.decode(chunk.value, { stream: true }))
      }
      parser.feed(`${decoder.decode()}\n\n`)
    } finally {
      await reader.cancel().catch(() => {})
    }
    if (!done && !finish) {
      throw new Error('Model stream interrupted')
    }
  }
  if (finish && !['stop', 'tool_calls'].includes(finish)) {
    throw new Error(`Model stopped: ${finish}`)
  }
  if (!calls.size && !text.trim()) {
    throw new Error('Model returned an empty reply')
  }
  const tool_calls = [...calls.values()]
  if (
    tool_calls.some((call) => !call.id || !call.function.name) ||
    new Set(tool_calls.map((call) => call.id)).size !== calls.size
  ) {
    throw new Error('Invalid tool calls')
  }
  return { role: 'assistant', content: text || null, ...(calls.size ? { tool_calls } : {}) }
}

function thinkingParameters(request: HarnessRequest, model: Provider) {
  const mode = request.thinking ?? model.thinking
  if (!mode || mode === 'default') {
    return {}
  }
  const enabled = mode === 'think'
  switch (model.thinkingFormat) {
    case 'parameter':
      return { enable_thinking: enabled }
    case 'think':
      return { think: enabled }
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
  signal: AbortSignal,
  onText: (part: string) => void
): Promise<HarnessReply> {
  const available: SessionTool[] = [
    ...availableHarnessTools(model.tools, request.localWorkspace),
    ...(request.workflow?.tools ?? [])
  ]
  if (request.svnWorkingCopy && model.tools.includes('read')) {
    available.push('svn')
  }
  const tools = request.finishWithResults ? [] : available
  const content = harnessSystemPrompt(model, request, available)
  const response = await fetch(endpoint(model.baseUrl), {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(600000)]),
    headers: {
      'Content-Type': 'application/json',
      ...(model.apiKey ? { Authorization: `Bearer ${model.apiKey}` } : {})
    },
    body: JSON.stringify({
      model: model.model,
      stream: true,
      temperature: model.temperature,
      max_tokens: model.maxTokens,
      ...thinkingParameters(request, model),
      messages: [{ role: 'system', content }, ...harnessTurnMessages(request, model)],
      ...(tools.length ? { tools: tools.map(definition) } : {})
    })
  })
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500)
    throw new Error(
      `HTTP ${response.status} ${model.apiKey ? detail.replaceAll(model.apiKey, '***') : detail}`
    )
  }
  return parseCompletion(response, onText)
}
