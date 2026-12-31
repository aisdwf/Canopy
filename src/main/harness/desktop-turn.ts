import { publicMessage } from './reasoning'
import type { WebContents } from 'electron'
import { isDeepStrictEqual } from 'node:util'
import type { FinchEvent, FinchToolResult, FinchTurn } from '../../shared/finch-turn'
import type { HarnessCall, HarnessProvider, SessionTool } from '../../shared/harness'
import { readConfig } from './config'
import { loadHarnessSession, saveHarnessSession } from './history'
import { saveInputSchema, checkHistoryVersion } from './history-schema'
import { runFinchTurn } from './finch-runtime'

const activeSessions = new Set<string>()
const tools = new Map<string, { sequence: number; resolve: (value: FinchToolResult) => void }>()

export function finishTool(id: string, sequence: number, result: FinchToolResult): void {
  const pending = tools.get(id)
  if (pending && pending.sequence === sequence) {
    pending.resolve(result)
  }
}

export function reserveSession(sessionId: string): () => void {
  const key = sessionId.toLowerCase()
  if (activeSessions.has(key)) {
    throw new Error('Finch session already running')
  }
  activeSessions.add(key)
  return () => {
    activeSessions.delete(key)
  }
}

export async function desktopTurn(
  sender: WebContents,
  request: FinchTurn,
  signal: AbortSignal,
  model: HarnessProvider,
  configuredTools: SessionTool[]
): Promise<string> {
  const session = saveInputSchema.parse(request.session)
  const sessionId = session.sessionId.toLowerCase()
  if (session.workspace !== request.workspace || session.modelId !== request.modelId) {
    throw new Error('Invalid Finch session context')
  }
  const release = reserveSession(sessionId)
  const id = `${sender.id}:${request.requestId}`
  let sequence = 0
  const emit = (event: FinchEvent) => {
    if (
      !sender.isDestroyed() &&
      (!signal.aborted || (event.type !== 'delta' && event.type !== 'reasoning'))
    ) {
      sender.send('harness:turn', request.requestId, event)
    }
  }
  const execute = async (call: HarnessCall, vision: boolean) => {
    signal.throwIfAborted()
    const { promise, resolve, reject } = Promise.withResolvers<FinchToolResult>()
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    sequence++
    tools.set(id, { sequence, resolve })
    try {
      emit({ type: 'tool', sequence, call, vision })
      return await promise
    } finally {
      tools.delete(id)
      signal.removeEventListener('abort', abort)
    }
  }
  try {
    const existing = await loadHarnessSession(sessionId)
    checkHistoryVersion(existing, session)
    const prior = existing?.messages ?? []
    if (!isDeepStrictEqual(prior.map(publicMessage), request.session.messages.slice(0, -1))) {
      throw new Error('This Finch session changed. Reopen it before sending.')
    }
    session.messages = [...prior, session.messages.at(-1)!]
    signal.throwIfAborted()
    await runFinchTurn(
      { ...request, session },
      {
        model,
        tools: configuredTools,
        signal,
        emit,
        execute,
        checkConfig: async () => {
          if ((await readConfig()).revision !== request.revision) {
            throw new Error('Finch settings changed. Reopen the chat.')
          }
        },
        checkpoint: async (record) => {
          const saved = await saveHarnessSession({
            ...record,
            title: undefined,
            titleSource: undefined
          })
          if (!saved) {
            throw new Error('Failed to save Finch history')
          }
          record.historyRevision = saved.historyRevision
        }
      }
    )
    return session.historyRevision!
  } finally {
    release()
  }
}
