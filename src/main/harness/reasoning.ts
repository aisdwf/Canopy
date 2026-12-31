import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  endpoint,
  type HarnessMessage,
  type HarnessProvider,
  type HarnessReply
} from '../../shared/harness'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'

export function providerScope(model: HarnessProvider): string {
  return createHash('sha256')
    .update(JSON.stringify([endpoint(model.baseUrl), model.model]))
    .digest('hex')
}

const detailSchema = lazyZodSchema(() =>
  z.object({
    type: z.enum(['reasoning.text', 'reasoning.summary', 'reasoning.encrypted']),
    id: z.string().nullish(),
    index: z.number().int().nonnegative().optional(),
    format: z.string().nullish(),
    text: z.string().nullish(),
    summary: z.string().nullish(),
    signature: z.string().nullish(),
    data: z.string().nullish()
  })
)

export const responseReasoning = lazyZodSchema(() =>
  z.object({
    type: z.literal('reasoning'),
    id: z.string().optional(),
    summary: z.array(z.object({ type: z.literal('summary_text'), text: z.string() })),
    encrypted_content: z.string().nullish(),
    signature: z.string().nullish(),
    content: z.array(z.object({ type: z.literal('reasoning_text'), text: z.string() })).nullish(),
    status: z.enum(['completed', 'in_progress', 'incomplete']).optional()
  })
)

// Refer to the reply's text and calls so history only stores each payload once.
const outputLayout = lazyZodSchema(() =>
  z.union([
    responseReasoning,
    z.object({
      type: z.literal('message'),
      length: z.number().int().nonnegative(),
      phase: z.enum(['commentary', 'final_answer']).nullish()
    }),
    z.object({ type: z.literal('function_call'), id: z.string().optional() })
  ])
)

export const continuationSchema = lazyZodSchema(() =>
  z.object({
    scope: z.string().regex(/^[a-f0-9]{64}$/),
    state: z.discriminatedUnion('format', [
      z.object({
        format: z.literal('chat'),
        reasoning_content: z.string().optional(),
        reasoning: z.string().optional(),
        reasoning_details: z.array(detailSchema).optional(),
        reasoning_signature: z.string().optional(),
        encrypted_content: z.string().optional(),
        signatures: z.array(z.string().nullable()).optional()
      }),
      z.object({ format: z.literal('responses'), output: z.array(outputLayout) })
    ])
  })
)

export type Continuation = z.infer<typeof continuationSchema>
type ChatState = Extract<Continuation['state'], { format: 'chat' }>
export type OutputLayout = z.infer<typeof outputLayout>[]
export type StoredReply = HarnessReply & { continuation?: Continuation }

function visibleReasoning(state: Continuation['state']): string | undefined {
  if (state.format === 'responses') {
    return (
      state.output
        .flatMap((item) => (item.type === 'reasoning' ? item.summary.map((part) => part.text) : []))
        .join('\n\n') || undefined
    )
  }
  if (state.reasoning_details) {
    return (
      state.reasoning_details
        .map((detail) => {
          if (detail.type === 'reasoning.summary') {
            return detail.summary
          }
          if (detail.type === 'reasoning.text') {
            return detail.text
          }
          return undefined
        })
        .filter(Boolean)
        .join('\n\n') || undefined
    )
  }
  return state.reasoning_content || state.reasoning
}

export function publicReply({ continuation, ...reply }: StoredReply): HarnessReply {
  const reasoningText = continuation && visibleReasoning(continuation.state)
  return reasoningText ? { ...reply, reasoningText } : reply
}

export function publicMessage(message: HarnessMessage): HarnessMessage {
  return message.role === 'assistant' ? publicReply(message) : message
}

export class ChatReasoning {
  private content = ''
  private reasoning = ''
  private signature = ''
  private encrypted?: string
  private details: z.infer<typeof detailSchema>[] = []
  private signatures = new Map<number, string>()

  add(
    part: {
      reasoning_content?: unknown
      reasoning?: unknown
      reasoning_signature?: unknown
      encrypted_content?: unknown
      reasoning_details?: unknown
    },
    streaming: boolean,
    onReasoning?: (text: string) => void
  ) {
    if (typeof part.reasoning_content === 'string') {
      this.content += part.reasoning_content
    }
    if (typeof part.reasoning === 'string') {
      this.reasoning += part.reasoning
    }
    if (typeof part.reasoning_signature === 'string') {
      this.signature += part.reasoning_signature
    }
    if (typeof part.encrypted_content === 'string' && part.encrypted_content) {
      this.encrypted = part.encrypted_content
    }
    if (!Array.isArray(part.reasoning_details) || !part.reasoning_details.length) {
      if (!this.details.length) {
        const text = part.reasoning_content || part.reasoning
        if (typeof text === 'string' && text) {
          onReasoning?.(text)
        }
      }
      return
    }
    for (const raw of part.reasoning_details) {
      const parsed = detailSchema.safeParse(raw)
      if (!parsed.success) {
        continue
      }
      const detail = parsed.data
      if (detail.type === 'reasoning.summary' && detail.summary) {
        onReasoning?.(detail.summary)
      }
      if (detail.type === 'reasoning.text' && detail.text) {
        onReasoning?.(detail.text)
      }
      const previous =
        streaming &&
        this.details.find(
          (item) =>
            item.type === detail.type &&
            (detail.index != null
              ? item.index === detail.index
              : detail.id != null && detail.id === item.id)
        )
      if (!previous) {
        this.details.push(detail)
        continue
      }
      if (detail.id != null) {
        previous.id ??= detail.id
      }
      if (detail.format != null) {
        previous.format ??= detail.format
      }
      for (const key of ['text', 'summary', 'data', 'signature'] as const) {
        if (detail[key] != null) {
          previous[key] = (previous[key] ?? '') + detail[key]
        }
      }
    }
  }

  sign(index: number, signature: string) {
    this.signatures.set(index, (this.signatures.get(index) ?? '') + signature)
  }

  finish(indices: number[]): ChatState | undefined {
    const state: ChatState = { format: 'chat' }
    if (this.details.length) {
      state.reasoning_details = this.details
    } else if (this.content.trim()) {
      state.reasoning_content = this.content
    } else if (this.reasoning.trim()) {
      state.reasoning = this.reasoning
    }
    if (this.signature) {
      state.reasoning_signature = this.signature
    }
    if (this.encrypted) {
      state.encrypted_content = this.encrypted
    }
    if (this.signatures.size) {
      state.signatures = indices.map((index) => this.signatures.get(index) ?? null)
    }
    return Object.keys(state).length > 1 ? state : undefined
  }
}
