import { randomUUID } from 'node:crypto'
import { fileStatSignature } from '../filesystem/file-stat-signature'
import { lock } from '../../shared/filesystem/file-lock'
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { saveInputSchema, toSummary, decodeSession, checkHistoryVersion } from './history-schema'
import { normalizeRuntimePathForComparison } from '../../shared/file-access/cross-platform-path'
import {
  deriveHarnessPreviewMessages,
  deriveHarnessSessionTitle,
  isValidHarnessSessionId,
  normalizeHarnessSessionTitle,
  type HarnessRewind,
  type HarnessSessionSaveInput,
  type HarnessSessionSummary,
  type HarnessStoredSession,
  type HarnessTitleSource
} from '../../shared/harness-history'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'

export function defaultHarnessSessionsDir(): string {
  return join(homedir(), '.canopy', 'harness-sessions')
}

function sessionFilePath(sessionId: string, rootDir = defaultHarnessSessionsDir()): string {
  if (!isValidHarnessSessionId(sessionId)) {
    throw new Error('Invalid Finch session ID')
  }
  return join(rootDir, `${sessionId.toLowerCase()}.json`)
}

async function readStoredSessionFile(filePath: string): Promise<HarnessStoredSession | null> {
  try {
    const raw = await readFile(filePath, 'utf8')
    return decodeSession(raw, basename(filePath))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
}

// Cache only small summaries. Atomic replacement and external edits invalidate the stat identity.
const summariesByPath = new Map<string, { signature: string; summary: HarnessSessionSummary }>()
function rememberSummary(path: string, signature: string, summary: HarnessSessionSummary) {
  if (summariesByPath.size >= 2048) {
    summariesByPath.clear()
  }
  summariesByPath.set(path, { signature, summary })
}

async function readSummary(path: string): Promise<HarnessSessionSummary | null> {
  const signature = await stat(path, { bigint: true }).then(
    fileStatSignature,
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  )
  if (!signature) {
    summariesByPath.delete(path)
    return null
  }
  const cached = summariesByPath.get(path)
  if (cached?.signature === signature) {
    return cached.summary
  }
  const record = await readStoredSessionFile(path)
  if (!record) {
    return null
  }
  const summary = toSummary(record)
  rememberSummary(path, signature, summary)
  return summary
}

async function publishSession(filePath: string, record: HarnessStoredSession) {
  await stageCredentialFile(filePath, JSON.stringify(record), {
    createDirectory: true,
    durable: true
  })
  const summary = toSummary(record)
  const signature = await stat(filePath, { bigint: true }).then(fileStatSignature, () => null)
  if (signature) {
    rememberSummary(filePath, signature, structuredClone(summary))
  }
  return summary
}

export async function loadRewindSource(input: HarnessRewind): Promise<HarnessStoredSession> {
  const session = await loadHarnessSession(input.sessionId)
  checkHistoryVersion(session, input)
  if (
    !session ||
    !Number.isSafeInteger(input.index) ||
    session.messages[input.index]?.role !== 'user'
  ) {
    throw new Error('Invalid Finch rewind target. Reopen the session.')
  }
  return session
}

// Other app processes must not publish between checking a revision and replacing its file.
function mutateHistory<T>(filePath: string, run: () => Promise<T>): Promise<T> {
  return inCredentialFileOrder(filePath, async () => {
    await mkdir(dirname(filePath), { recursive: true, mode: 0o700 })
    const release = await lock(filePath)
    try {
      return await run()
    } finally {
      // A cleanup error after publication must not roll back the workspace.
      await release().catch((error) => console.warn('Finch history lock cleanup failed', error))
    }
  })
}

export async function saveHarnessSession(
  input: HarnessSessionSaveInput,
  rootDir = defaultHarnessSessionsDir()
): Promise<HarnessSessionSummary | null> {
  const parsed = saveInputSchema.parse(input)
  const filePath = sessionFilePath(parsed.sessionId, rootDir)
  return mutateHistory(filePath, async () => {
    const existing = await readSummary(filePath)
    checkHistoryVersion(existing, parsed)
    if (parsed.messages.length === 0) {
      await rm(filePath)
      summariesByPath.delete(filePath)
      return null
    }
    const now = new Date().toISOString()
    const inputTitle = parsed.title ? normalizeHarnessSessionTitle(parsed.title) : ''
    const keepExistingTitle =
      existing &&
      existing.titleSource &&
      existing.titleSource !== 'auto' &&
      (!parsed.titleSource || parsed.titleSource === 'auto')
    const title =
      inputTitle && parsed.titleSource && parsed.titleSource !== 'auto'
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
      historyRevision: randomUUID(),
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
      timings:
        parsed.timings ?? (existing ? (await readStoredSessionFile(filePath))?.timings : undefined)
    }
    return publishSession(filePath, record)
  })
}

export async function renameHarnessSession(
  sessionId: string,
  title: string,
  source: HarnessTitleSource = 'user',
  rootDir = defaultHarnessSessionsDir(),
  expectedRevision?: string
): Promise<HarnessSessionSummary | null> {
  const normalized = normalizeHarnessSessionTitle(title)
  if (!normalized) {
    throw new Error('Title cannot be empty')
  }
  const filePath = sessionFilePath(sessionId, rootDir)
  return mutateHistory(filePath, async () => {
    const existing = await readStoredSessionFile(filePath)
    if (!existing) {
      return null
    }
    if (expectedRevision !== undefined && existing.historyRevision !== expectedRevision) {
      return null
    }
    if (source === 'model' && existing.titleSource && existing.titleSource !== 'auto') {
      return toSummary(existing)
    }
    const record: HarnessStoredSession = {
      ...existing,
      title: normalized,
      titleSource: source
    }
    return publishSession(filePath, record)
  })
}

export async function loadHarnessSession(
  sessionId: string,
  rootDir = defaultHarnessSessionsDir()
): Promise<HarnessStoredSession | null> {
  const filePath = sessionFilePath(sessionId, rootDir)
  return inCredentialFileOrder(filePath, async () => {
    const session = await readStoredSessionFile(filePath)
    if (!session) {
      return null
    }
    // A crash can leave a saved tool batch partially executed. Never replay side effects.
    const { messages, steps } = session
    const index = messages.findLastIndex((message) => message.role !== 'tool')
    const assistant = messages[index]
    if (assistant?.role === 'assistant' && assistant.tool_calls?.length) {
      const step = steps?.findLast((row) => row.end === index)
      const completed = messages.length - index - 1
      for (const call of assistant.tool_calls.slice(completed)) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: 'Interrupted. Verify any changes before retrying.'
        })
        step?.tools.push({ status: 'cancelled', elapsedMs: 0, approvalMs: 0 })
      }
      session.messageCount = messages.length
    }
    return session
  })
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
    const session = await readSummary(join(rootDir, name)).catch(() => null)
    if (!session || session.messageCount === 0) {
      continue
    }
    if (
      normalizedScope &&
      !normalizedScope.has(normalizeRuntimePathForComparison(session.workspace))
    ) {
      continue
    }
    summaries.push(structuredClone(session))
  }
  return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
}

export async function deleteHarnessSession(
  sessionId: string,
  rootDir = defaultHarnessSessionsDir(),
  expectedRevision?: string
): Promise<boolean> {
  const filePath = sessionFilePath(sessionId, rootDir)
  return mutateHistory(filePath, async () => {
    try {
      if (
        expectedRevision !== undefined &&
        (await readSummary(filePath))?.historyRevision !== expectedRevision
      ) {
        throw new Error('Finch history changed. Refresh the list before deleting.')
      }
      await rm(filePath)
      summariesByPath.delete(filePath)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return false
      }
      throw error
    }
  })
}
