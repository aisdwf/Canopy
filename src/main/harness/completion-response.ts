import { ChatReasoning, type Continuation, type StoredReply } from './reasoning'
import { ResponsesStream } from './responses'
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
    reasoning_signature: z.unknown().optional(),
    encrypted_content: z.unknown().optional(),
    reasoning_details: z.unknown().optional(),
    tool_calls: z
      .array(
        z.object({
          index: z.number().int().nonnegative().optional(),
          id: z.string().nullish(),
          extra_content: z
            .object({ google: z.object({ thought_signature: z.string().nullish() }).nullish() })
            .nullish()
            .catch(undefined),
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
        reasoning_tokens: count,
        completion_tokens_details: z.object({ reasoning_tokens: count }).nullish().catch(undefined),
        output_tokens_details: z.object({ reasoning_tokens: count }).nullish().catch(undefined),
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
  startedAt = performance.now(),
  scope?: string,
  responses = false,
  onReasoning?: (text: string) => void
): Promise<HarnessCompletion & StoredReply> {
  const stream = responses ? new ResponsesStream() : undefined
  const reasoning = new ChatReasoning()
  let state: Continuation['state'] | undefined
  let json: unknown
  const snapshot: HarnessSnapshot = { entries }
  let firstTokenAt: number | undefined
  let lastTokenAt: number | undefined
  let phase: HarnessPhase | undefined
  let text = ''
  const calls = new Map<number, HarnessCall>()
  let done = false
  let finish: string | undefined
  let receivedAt: number | undefined
  function emit(nextPhase: HarnessPhase, part = '') {
    if (nextPhase === 'reasoning') {
      snapshot.reasoningObserved = true
    }
    if (receivedAt != null) {
      snapshot.firstTokenMs ??= Math.max(0, receivedAt - startedAt)
      firstTokenAt ??= receivedAt
      // An interval belongs to the phase already in progress. Batched frames have no measurable span.
      if (phase && lastTokenAt != null && receivedAt > lastTokenAt) {
        snapshot.decode ??= { reasoning: 0, text: 0, arguments: 0 }
        snapshot.decode[phase] += receivedAt - lastTokenAt
      }
      lastTokenAt = receivedAt
    }
    if (part || phase !== nextPhase) {
      onText(part, nextPhase)
    }
    phase = nextPhase
  }
  function consume(value: unknown): void {
    if (stream) {
      return stream.consume(value, emit, onReasoning)
    }
    const data = frame.parse(value)
    if (data.error) {
      throw new Error('Model returned an error')
    }
    // OpenAI sends accounting in a separate frame with an empty choices array.
    const { usage, timings } = data
    snapshot.inputTokens = usage?.prompt_tokens ?? snapshot.inputTokens
    snapshot.outputTokens =
      usage?.completion_tokens ?? timings?.predicted_n ?? snapshot.outputTokens
    snapshot.reasoningTokens =
      usage?.completion_tokens_details?.reasoning_tokens ??
      usage?.output_tokens_details?.reasoning_tokens ??
      usage?.reasoning_tokens ??
      snapshot.reasoningTokens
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
    if (!delta) {
      return
    }
    reasoning.add(delta, !!choice.delta, onReasoning)
    if (
      delta.reasoning_content ||
      delta.reasoning ||
      delta.reasoning_signature ||
      delta.encrypted_content ||
      (Array.isArray(delta.reasoning_details) && delta.reasoning_details.length)
    ) {
      emit('reasoning')
    }
    if (delta.content) {
      text += delta.content
      emit('text', delta.content)
    }
    if (delta.tool_calls?.length) {
      emit('arguments')
    }
    delta.tool_calls?.forEach((part, i) => {
      const index = part.index ?? i
      const signature = part.extra_content?.google?.thought_signature
      if (signature) {
        reasoning.sign(index, signature)
      }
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
    json = await response.json().catch(() => {
      throw new Error('Invalid model response')
    })
    if (!stream) {
      consume(json)
    }
  } else {
    if (!response.body) {
      throw new Error('Model returned no body')
    }
    const parser = createParser({
      onEvent: ({ data }) => {
        if (data.trim() === '[DONE]') {
          done = true
        } else if (!done) {
          let value: unknown
          try {
            value = JSON.parse(data)
          } catch {
            throw new Error('Invalid model stream')
          }
          consume(value)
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
    if (!stream && !done && !finish) {
      throw new Error('Model stream interrupted')
    }
  }
  if (finish && !['stop', 'tool_calls'].includes(finish)) {
    throw new Error(
      finish === 'length' ? 'Model stopped: length' : 'Model stopped before completion'
    )
  }
  if (stream) {
    receivedAt = undefined
    const result = stream.finish(snapshot, emit, json)
    text = result.text
    result.calls.forEach((call, index) => calls.set(index, call))
    if (result.output.some((item) => item.type !== 'message' || item.phase)) {
      state = { format: 'responses', output: result.output }
    }
  } else {
    state = reasoning.finish([...calls.keys()])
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
    ...(scope && state ? { continuation: { scope, state } } : {}),
    ...(calls.size ? { tool_calls } : {}),
    snapshot
  }
}
