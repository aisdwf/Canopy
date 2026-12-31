import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type {
  HarnessCall,
  HarnessMessage,
  HarnessPhase,
  HarnessSnapshot
} from '../../shared/harness'
import { responseReasoning, type OutputLayout, type StoredReply } from './reasoning'

function functionCall(call: HarnessCall, id?: string) {
  return {
    type: 'function_call',
    id,
    call_id: call.id,
    name: call.function.name,
    arguments: call.function.arguments
  }
}

function assistantItems(reply: StoredReply, scope: string): unknown[] {
  const { content, tool_calls = [], continuation } = reply
  const state = continuation?.scope === scope ? continuation.state : undefined
  if (state?.format !== 'responses') {
    return [
      ...(content ? [{ role: 'assistant', content }] : []),
      ...tool_calls.map((call) => functionCall(call))
    ]
  }
  let offset = 0
  let index = 0
  const items = state.output.map((item) => {
    if (item.type === 'reasoning') {
      return item
    }
    if (item.type === 'function_call') {
      const call = tool_calls[index++]
      if (!call) {
        throw new Error('Invalid saved response layout')
      }
      return functionCall(call, item.id)
    }
    const text = content?.slice(offset, offset + item.length)
    offset += item.length
    return { role: 'assistant', content: text, phase: item.phase }
  })
  if (offset !== (content?.length ?? 0) || index !== tool_calls.length) {
    throw new Error('Invalid saved response layout')
  }
  return items
}

export function responseInput(message: HarnessMessage, scope: string): unknown[] {
  if (message.role === 'assistant') {
    return assistantItems(message, scope)
  }
  if (message.role === 'tool') {
    return [
      { type: 'function_call_output', call_id: message.tool_call_id, output: message.content }
    ]
  }
  return [
    {
      role: 'user',
      content: message.images?.length
        ? [
            ...(message.content ? [{ type: 'input_text', text: message.content }] : []),
            ...message.images.map((image_url) => ({ type: 'input_image', image_url }))
          ]
        : message.content
    }
  ]
}

const outputItem = lazyZodSchema(() =>
  z.union([
    responseReasoning,
    z.object({
      type: z.literal('message'),
      phase: z.enum(['commentary', 'final_answer']).nullish(),
      content: z.array(z.object({ type: z.literal('output_text'), text: z.string() }))
    }),
    z.object({
      type: z.literal('function_call'),
      id: z.string().optional(),
      call_id: z.string(),
      name: z.string(),
      arguments: z.string()
    })
  ])
)
const resultSchema = lazyZodSchema(() => {
  const count = z.number().int().nonnegative().optional().catch(undefined)
  return z.object({
    status: z.literal('completed'),
    output: z.array(outputItem).default([]),
    usage: z
      .object({
        input_tokens: count,
        output_tokens: count,
        input_tokens_details: z.object({ cached_tokens: count }).nullish(),
        output_tokens_details: z.object({ reasoning_tokens: count }).nullish()
      })
      .nullish()
  })
})
const eventSchema = lazyZodSchema(() =>
  z.object({
    type: z.string(),
    delta: z.string().optional(),
    response: z.unknown().optional(),
    output_index: z.number().int().nonnegative().optional(),
    item: z.unknown().optional()
  })
)

export class ResponsesStream {
  private streamed = ''
  private completedItems = new Map<number, z.infer<typeof outputItem>>()
  private result?: z.infer<typeof resultSchema>

  consume(
    value: unknown,
    emit: (phase: HarnessPhase, text?: string) => void,
    onReasoning?: (text: string) => void
  ) {
    const event = eventSchema.parse(value)
    switch (event.type) {
      case 'response.output_text.delta':
        this.streamed += event.delta ?? ''
        emit('text', event.delta)
        break
      case 'response.reasoning_summary_text.delta':
        if (event.delta) {
          onReasoning?.(event.delta)
        }
        emit('reasoning')
        break
      case 'response.reasoning_text.delta':
        emit('reasoning')
        break
      case 'response.function_call_arguments.delta':
        emit('arguments')
        break
      case 'response.output_item.done':
        if (event.output_index != null) {
          this.completedItems.set(event.output_index, outputItem.parse(event.item))
        }
        break
      case 'response.completed':
        this.result = resultSchema.parse(event.response)
        if (!this.result.output.length) {
          this.result.output = [...this.completedItems.entries()]
            .sort(([a], [b]) => a - b)
            .map(([, item]) => item)
        }
        for (const [index, item] of this.completedItems) {
          const final = this.result.output[index]
          if (item.type === 'reasoning' && final?.type === 'reasoning' && item.id === final.id) {
            final.encrypted_content ??= item.encrypted_content
            final.signature ??= item.signature
          }
        }
        break
      case 'response.failed':
      case 'response.incomplete':
      case 'error':
        throw new Error('Model response failed or incomplete')
    }
  }

  finish(
    snapshot: HarnessSnapshot,
    emit: (phase: HarnessPhase, text?: string) => void,
    json?: unknown
  ) {
    const result = json === undefined ? this.result : resultSchema.parse(json)
    if (!result) {
      throw new Error('Model stream interrupted')
    }
    const { usage } = result
    snapshot.inputTokens = usage?.input_tokens
    snapshot.outputTokens = usage?.output_tokens
    snapshot.reasoningTokens = usage?.output_tokens_details?.reasoning_tokens
    snapshot.cachedInputTokens = usage?.input_tokens_details?.cached_tokens
    const output: OutputLayout = []
    const calls: HarnessCall[] = []
    let text = ''
    for (const item of result.output) {
      switch (item.type) {
        case 'reasoning':
          output.push(item)
          snapshot.reasoningObserved = true
          break
        case 'message': {
          const part = item.content.map((entry) => entry.text).join('')
          text += part
          output.push({ type: 'message', length: part.length, phase: item.phase })
          break
        }
        case 'function_call':
          output.push({ type: 'function_call', id: item.id })
          calls.push({
            type: 'function',
            id: item.call_id,
            function: { name: item.name, arguments: item.arguments }
          })
          break
      }
    }
    if (text.startsWith(this.streamed) && text.length > this.streamed.length) {
      emit('text', text.slice(this.streamed.length))
    }
    return { text, calls, output }
  }
}
