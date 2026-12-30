import { createParser } from 'eventsource-parser'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type {
  HarnessCall,
  HarnessPhase,
  HarnessCompletion,
  HarnessSnapshot
} from '../../shared/harness'
import type { ContextEntry } from '../../shared/agent-session/conversation-context/agent-session-context-usage'

const frame = lazyZodSchema(() => {
  const count = z.number().int().nonnegative().optional().catch(undefined)
  const message = z.object({
    content: z.string().nullish(),
    reasoning_content: z.unknown().optional(),
    reasoning: z.unknown().optional(),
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
    usage: z
      .object({
        prompt_tokens: count,
        completion_tokens: count,
        prompt_cache_hit_tokens: count,
        prompt_tokens_details: z.object({ cached_tokens: count }).nullish(),
        context_window: count
      })
      .nullish()
      .catch(undefined),
    timings: z
      .object({
        predicted_ms: z.number().positive().optional(),
        predicted_n: count,
        prompt_n: count,
        cache_n: count
      })
      .nullish()
      .catch(undefined),
    context_window: count,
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
  onText: (part: string, phase?: HarnessPhase) => void,
  entries: ContextEntry[] = [],
  startedAt = performance.now()
): Promise<HarnessCompletion> {
  const snapshot: HarnessSnapshot = { entries }
  let firstTokenAt: number | undefined
  let lastTokenAt: number | undefined
  let phase: HarnessPhase | undefined
  let text = ''
  const calls = new Map<number, HarnessCall>()
  let done = false
  let finish: string | undefined
  function consume(value: unknown, receivedAt?: number): void {
    const data = frame.parse(value)
    if (data.error) {
      throw new Error(data.error.message)
    }
    // OpenAI sends accounting in a separate frame with an empty choices array.
    const { usage, timings } = data
    snapshot.inputTokens = usage?.prompt_tokens ?? snapshot.inputTokens
    snapshot.outputTokens =
      usage?.completion_tokens ?? timings?.predicted_n ?? snapshot.outputTokens
    snapshot.cachedInputTokens =
      usage?.prompt_tokens_details?.cached_tokens ??
      usage?.prompt_cache_hit_tokens ??
      timings?.cache_n ??
      snapshot.cachedInputTokens
    snapshot.windowTokens = usage?.context_window || data.context_window || snapshot.windowTokens
    snapshot.generationMs = timings?.predicted_ms ?? snapshot.generationMs
    if (snapshot.inputTokens == null && timings?.prompt_n != null) {
      snapshot.inputTokens = timings.prompt_n + (timings.cache_n ?? 0)
    }
    const choice = data.choices?.[0]
    if (!choice) {
      return
    }
    finish = choice.finish_reason ?? finish
    const delta = choice.delta ?? choice.message
    const nextPhase = delta?.tool_calls?.length
      ? 'arguments'
      : delta?.content
        ? 'text'
        : delta?.reasoning_content || delta?.reasoning
          ? 'reasoning'
          : undefined
    if (nextPhase && receivedAt != null) {
      snapshot.firstTokenMs ??= Math.max(0, receivedAt - startedAt)
      firstTokenAt ??= receivedAt
      snapshot.decode ??= { reasoning: 0, text: 0, arguments: 0 }
      // Attribute each inter-frame interval once, even when a frame carries multiple fields.
      if (lastTokenAt != null) {
        snapshot.decode[nextPhase] += receivedAt - lastTokenAt
      }
      lastTokenAt = receivedAt
      if (nextPhase !== phase && !delta?.content) {
        onText('', nextPhase)
      }
      phase = nextPhase
    }
    if (delta?.content) {
      text += delta.content
      onText(delta.content, nextPhase)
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
    let receivedAt: number
    const parser = createParser({
      onEvent: ({ data }) => {
        if (data.trim() === '[DONE]') {
          done = true
        } else if (!done) {
          consume(JSON.parse(data), receivedAt)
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
        receivedAt = performance.now()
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
  if (firstTokenAt != null && lastTokenAt != null && lastTokenAt > firstTokenAt) {
    snapshot.generationMs ??= lastTokenAt - firstTokenAt
  }
  return {
    role: 'assistant',
    content: text || null,
    ...(calls.size ? { tool_calls } : {}),
    snapshot
  }
}
