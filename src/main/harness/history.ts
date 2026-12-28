import { readdir, readFile, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isThinkingMode, type ThinkingMode } from '../../shared/harness'
import {
  deriveHarnessPreviewMessages,
  deriveHarnessSessionTitle,
  HARNESS_PERMISSION_MODES,
  HARNESS_TITLE_SOURCES,
  isValidHarnessSessionId,
  normalizeHarnessSessionTitle,
  type HarnessSessionSaveInput,
  type HarnessSessionSummary,
  type HarnessStoredSession,
  type HarnessTitleSource
} from '../../shared/harness-history'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'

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
      content: z.string()
    }),
    z.object({
      role: z.literal('assistant'),
      content: z.string().nullable(),
      tool_calls: z.array(harnessCallSchema).optional()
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
    .catch(undefined)
})

// Explicit fields prevent API keys, base URLs, headers or config revisions from entering history.
const saveInputSchema = lazyZodSchema(() =>
  z.object({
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
    steps: stepsSchema,
    messages: z.array(harnessMessageSchema),
    timings: z.array(timingSchema.nullable()).optional()
  })
)

export function defaultHarnessSessionsDir(): string {
  return join(homedir(), '.canopy', 'harness-sessions')
}

function sessionFilePath(sessionId: string, rootDir = defaultHarnessSessionsDir()): string {
  if (!isValidHarnessSessionId(sessionId)) {
    throw new Error('Invalid Finch session ID')
  }
  return join(rootDir, `${sessionId.toLowerCase()}.json`)
}

function toSummary(session: HarnessStoredSession): HarnessSessionSummary {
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

async function readStoredSessionFile(filePath: string): Promise<HarnessStoredSession | null> {
  try {
    const raw = await readFile(filePath, 'utf8')
    return storedSessionSchema.parse(JSON.parse(raw))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    return null
  }
}

export async function saveHarnessSession(
  input: HarnessSessionSaveInput,
  rootDir = defaultHarnessSessionsDir()
): Promise<HarnessSessionSummary | null> {
  const parsed = saveInputSchema.parse(input)
  const filePath = sessionFilePath(parsed.sessionId, rootDir)
  return inCredentialFileOrder(filePath, async () => {
    if (parsed.messages.length === 0) {
      await rm(filePath, { force: true })
      return null
    }
    const existing = await readStoredSessionFile(filePath)
    const now = new Date().toISOString()
    const inputTitle = parsed.title ? normalizeHarnessSessionTitle(parsed.title) : ''
    const keepExistingTitle =
      existing &&
      existing.titleSource &&
      existing.titleSource !== 'auto' &&
      (!parsed.titleSource || parsed.titleSource === 'auto')
    const title = inputTitle && parsed.titleSource && parsed.titleSource !== 'auto'
      ? inputTitle
      : keepExistingTitle
        ? existing.title
        : inputTitle || deriveHarnessSessionTitle(parsed.messages)
    const titleSource: HarnessTitleSource =
      inputTitle && parsed.titleSource && parsed.titleSource !== 'auto'
        ? parsed.titleSource
        : keepExistingTitle
          ? existing.titleSource!
          : 'auto'
    const record: HarnessStoredSession = {
      version: 1,
      sessionId: parsed.sessionId,
      title,
      titleSource,
      workspace: parsed.workspace,
      worktreeId: parsed.worktreeId,
      executionHostId: parsed.executionHostId,
      ...(parsed.branch ? { branch: parsed.branch } : {}),
      ...(parsed.modelId ? { modelId: parsed.modelId } : {}),
      ...(parsed.modelName ? { modelName: parsed.modelName } : {}),
      ...(parsed.thinking ? { thinking: parsed.thinking } : {}),
      permissionMode: parsed.permissionMode,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      messageCount: parsed.messages.length,
      previewMessages: deriveHarnessPreviewMessages(parsed.messages),
      steps: parsed.steps,
      messages: parsed.messages,
      ...(parsed.timings
        ? { timings: parsed.timings }
        : existing?.timings
          ? { timings: existing.timings }
          : {})
    }
    await stageCredentialFile(filePath, JSON.stringify(record), {
      createDirectory: true,
      durable: true
    })
    return toSummary(record)
  })
}

export async function renameHarnessSession(
  sessionId: string,
  title: string,
  source: HarnessTitleSource = 'user',
  rootDir = defaultHarnessSessionsDir()
): Promise<HarnessSessionSummary | null> {
  const normalized = normalizeHarnessSessionTitle(title)
  if (!normalized) {
    throw new Error('Title cannot be empty')
  }
  const filePath = sessionFilePath(sessionId, rootDir)
  return inCredentialFileOrder(filePath, async () => {
    const existing = await readStoredSessionFile(filePath)
    if (!existing) {
      return null
    }
    const record: HarnessStoredSession = {
      ...existing,
      title: normalized,
      titleSource: source
    }
    await stageCredentialFile(filePath, JSON.stringify(record), {
      createDirectory: true,
      durable: true
    })
    return toSummary(record)
  })
}

export async function loadHarnessSession(
  sessionId: string,
  rootDir = defaultHarnessSessionsDir()
): Promise<HarnessStoredSession | null> {
  const filePath = sessionFilePath(sessionId, rootDir)
  return inCredentialFileOrder(filePath, () => readStoredSessionFile(filePath))
}

export async function listHarnessSessions(
  scopePaths?: readonly string[],
  rootDir = defaultHarnessSessionsDir()
): Promise<HarnessSessionSummary[]> {
  let entries: string[]
  try {
    entries = await readdir(rootDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }
  const normalizedScope =
    scopePaths && scopePaths.length > 0
      ? new Set(scopePaths.map((value) => normalizeRuntimePathForComparison(value)))
      : null
  const summaries: HarnessSessionSummary[] = []
  for (const name of entries) {
    if (!name.endsWith('.json')) {
      continue
    }
    const id = name.slice(0, -'.json'.length)
    if (!isValidHarnessSessionId(id)) {
      continue
    }
    const session = await readStoredSessionFile(join(rootDir, name))
    if (!session || session.messageCount === 0) {
      continue
    }
    if (
      normalizedScope &&
      !normalizedScope.has(normalizeRuntimePathForComparison(session.workspace))
    ) {
      continue
    }
    summaries.push(toSummary(session))
  }
  return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export async function deleteHarnessSession(
  sessionId: string,
  rootDir = defaultHarnessSessionsDir()
): Promise<boolean> {
  const filePath = sessionFilePath(sessionId, rootDir)
  return inCredentialFileOrder(filePath, async () => {
    try {
      await rm(filePath)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false
      }
      throw error
    }
  })
}
