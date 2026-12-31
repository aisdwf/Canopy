import { continuationSchema } from './reasoning'
import { createHash } from 'node:crypto'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isThinkingMode, type ThinkingMode } from '../../shared/harness'
import {
  HARNESS_PERMISSION_MODES,
  HARNESS_TITLE_SOURCES,
  isValidHarnessSessionId,
  type HarnessSessionSummary,
  type HarnessStoredSession,
  type HarnessSessionSaveInput
} from '../../shared/harness-history'

const harnessCallSchema = lazyZodSchema(() =>
  z.object({
    id: z.string(),
    type: z.literal('function'),
    function: z.object({
      name: z.string(),
      arguments: z.string()
    })
  })
)

const harnessMessageSchema = lazyZodSchema(() =>
  z.union([
    z.object({
      role: z.literal('user'),
      content: z.string(),
      images: z
        .array(z.string().regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/))
        .optional()
    }),
    z.object({
      role: z.literal('assistant'),
      content: z.string().nullable(),
      tool_calls: z.array(harnessCallSchema).optional(),
      continuation: continuationSchema.optional().catch(undefined)
    }),
    z.object({
      role: z.literal('tool'),
      tool_call_id: z.string(),
      content: z.string()
    })
  ])
)

const timingSchema = lazyZodSchema(() =>
  z.object({
    elapsedMs: z.number().nonnegative(),
    tokensPerSecond: z.number().nonnegative().nullable(),
    finishedAt: z.number().nonnegative().optional()
  })
)

const stepsSchema = lazyZodSchema(() => {
  const ms = z.number().nonnegative()
  const count = z.number().int().nonnegative()
  return z
    .array(
      z.object({
        turn: count,
        end: count,
        model: z.string(),
        status: z.enum(['ok', 'error', 'cancelled']),
        elapsedMs: ms,
        preparationMs: ms,
        firstTokenMs: ms.optional(),
        reasoningTokens: count.optional(),
        reasoningObserved: z.boolean().optional(),
        generationMs: ms.optional(),
        decode: z.object({ reasoning: ms, text: ms, arguments: ms }).optional(),
        inputTokens: count.optional(),
        cachedInputTokens: count.optional(),
        outputTokens: count.optional(),
        windowTokens: count.optional(),
        tools: z.array(
          z.object({
            elapsedMs: ms,
            approvalMs: ms,
            status: z.enum(['ok', 'error', 'denied', 'cancelled', 'skipped'])
          })
        ),
        header: z
          .array(
            z.object({
              kind: z.enum(['system', 'instructions', 'schema']),
              label: z.string().optional(),
              text: z.string()
            })
          )
          .optional(),
        userOverride: z.string().optional()
      })
    )
    .optional()
})

// Explicit fields prevent API keys, base URLs, headers or config revisions from entering history.
export const saveInputSchema = lazyZodSchema(() =>
  z.object({
    historyRevision: z.string().min(1).optional(),
    sessionId: z.string().refine(isValidHarnessSessionId, 'Invalid session ID'),
    title: z.string().optional(),
    titleSource: z.enum(HARNESS_TITLE_SOURCES).optional(),
    workspace: z.string().min(1),
    worktreeId: z.string().min(1),
    executionHostId: z.string().min(1),
    branch: z.string().optional(),
    modelId: z.string().optional(),
    modelName: z.string().optional(),
    thinking: z.custom<ThinkingMode>(isThinkingMode).optional(),
    permissionMode: z.enum(HARNESS_PERMISSION_MODES),
    steps: stepsSchema,
    messages: z.array(harnessMessageSchema),
    timings: z.array(timingSchema.nullable()).optional()
  })
)

const storedSessionSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    historyRevision: z.string().min(1).optional(),
    sessionId: z.string().refine(isValidHarnessSessionId, 'Invalid session ID'),
    title: z.string(),
    titleSource: z.enum(HARNESS_TITLE_SOURCES).optional(),
    workspace: z.string().min(1),
    worktreeId: z.string().min(1),
    executionHostId: z.string().min(1),
    branch: z.string().optional(),
    modelId: z.string().optional(),
    modelName: z.string().optional(),
    thinking: z.custom<ThinkingMode>(isThinkingMode).optional(),
    permissionMode: z.enum(HARNESS_PERMISSION_MODES),
    createdAt: z.string(),
    updatedAt: z.string(),
    messageCount: z.number().int().nonnegative(),
    previewMessages: z.array(
      z.object({
        role: z.enum(['user', 'assistant', 'tool']),
        text: z.string()
      })
    ),
    steps: stepsSchema.catch(undefined),
    messages: z.array(harnessMessageSchema),
    timings: z.array(timingSchema.nullable()).optional()
  })
)

export function toSummary(session: HarnessStoredSession): HarnessSessionSummary {
  const {
    version: _v,
    modelId: _m,
    thinking: _t,
    permissionMode: _p,
    steps: _steps,
    messages: _msg,
    timings: _timings,
    ...rest
  } = session
  return rest
}

export function decodeSession(raw: string, name: string): HarnessStoredSession {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new Error('Invalid Finch history JSON')
  }
  const session = storedSessionSchema.parse(value)
  if (`${session.sessionId.toLowerCase()}.json` !== name.toLowerCase()) {
    throw new Error('Finch history does not match its session ID')
  }
  return {
    ...session,
    historyRevision: session.historyRevision ?? createHash('sha256').update(raw).digest('hex')
  }
}

export function checkHistoryVersion(
  existing: HarnessSessionSummary | null,
  input: Pick<
    HarnessSessionSaveInput,
    'sessionId' | 'historyRevision' | 'worktreeId' | 'workspace' | 'executionHostId'
  >
): void {
  if (
    existing?.historyRevision !== input.historyRevision ||
    (existing &&
      (existing.sessionId.toLowerCase() !== input.sessionId.toLowerCase() ||
        existing.worktreeId !== input.worktreeId ||
        existing.executionHostId !== input.executionHostId ||
        normalizeRuntimePathForComparison(existing.workspace) !==
          normalizeRuntimePathForComparison(input.workspace)))
  ) {
    throw new Error('Finch history or workspace changed. Reopen the session before retrying.')
  }
}
