import { publicMessage, publicReply } from './reasoning'
import { AGENT_NAME } from '../../shared/app-lifecycle/identity/app-identity'
import type { IpcMainInvokeEvent } from 'electron'
import {
  availableHarnessTools,
  type HarnessApi,
  type HarnessProvider,
  type SessionTool,
  type HarnessInput,
  type HarnessRequest
} from '../../shared/harness'
import type { HarnessRewind, HarnessTitleSource } from '../../shared/harness-history'
import { isFullTrustWindowSender } from '../window/app-window-registry'
import type { IpcHandleRegistrar, IpcHandleListener } from '../ipc/lazy-ipc-group'
import { readConfig, saveConfig, summary, withToolSettings } from './config'
import { listModels } from './model-catalog'
import { projectShell } from './project-shell'
import { complete } from './completion'
import type { FinchToolResult, FinchTurn } from '../../shared/finch-turn'
import { desktopTurn, finishTool, reserveSession } from './desktop-turn'
import { worktreeTempEnv } from '../workspaces/worktree-temp'
import { runFinchShell } from './finch-process'
import {
  deleteHarnessSession,
  listHarnessSessions,
  loadHarnessSession,
  renameHarnessSession,
  loadRewindSource,
  saveHarnessSession
} from './history'

import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { detectImageFileSignature } from '../../shared/file-content/image-file-signature'
import {
  AGENT_IMAGE_MAX_BYTES,
  assertClipboardImageByteLengthWithinLimit
} from '../../shared/clipboard/clipboard-image'
import { saveClipboardImageBufferAsTempFile } from '../window/clipboard/clipboard-image-temp-file'

const rewinds = new Map<string, (commit: boolean) => ReturnType<HarnessApi['finishRewind']>>()

async function beginRewind({ sender }: IpcMainInvokeEvent, input: HarnessRewind) {
  const release = reserveSession(input.sessionId)
  const token = randomUUID()
  const key = `${sender.id}:${token}`
  const paths: string[] = []
  let closed = false
  function close() {
    if (closed) {
      return
    }
    closed = true
    rewinds.delete(key)
    sender.off('destroyed', close)
    sender.off('render-process-gone', close)
    sender.off('did-start-navigation', navigation)
    release()
  }
  function navigation({
    isMainFrame,
    isSameDocument
  }: Electron.WebContentsDidStartNavigationEventParams) {
    if (isMainFrame && !isSameDocument) {
      close()
    }
  }
  sender.once('destroyed', close)
  sender.once('render-process-gone', close)
  sender.on('did-start-navigation', navigation)
  try {
    const saved = await loadRewindSource(input)
    const { index } = input
    const prompt = saved.messages[index]
    if (prompt.role !== 'user') {
      throw new Error('Invalid Finch prompt')
    }
    let total = 0
    for (const data of prompt.images ?? []) {
      const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64')
      total += bytes.length
      assertClipboardImageByteLengthWithinLimit(total)
      const signature = detectImageFileSignature(bytes)
      if (
        !signature ||
        !data.startsWith(`data:${signature.mimeType};`) ||
        bytes.length > AGENT_IMAGE_MAX_BYTES
      ) {
        throw new Error('Cannot restore the saved image. History kept.')
      }
      paths.push(await saveClipboardImageBufferAsTempFile(bytes, { forNativeChatDraft: true }))
    }
    if (closed) {
      throw new Error('Finch window closed')
    }
    let committing = false
    rewinds.set(key, async (commit) => {
      if (committing) {
        throw new Error('Rewind is committing')
      }
      if (!commit) {
        close()
        return null
      }
      committing = true
      try {
        const result = await saveHarnessSession({
          ...saved,
          title: undefined,
          titleSource: undefined,
          messages: saved.messages.slice(0, index),
          steps: saved.steps?.filter((step) => step.turn < index),
          timings: saved.timings?.slice(0, index) ?? []
        })
        close()
        return result
      } finally {
        committing = false
      }
    })
    return { token, paths }
  } catch (error) {
    close()
    await Promise.allSettled(paths.map((path) => rm(path, { force: true })))
    throw error
  }
}

const requests = new Map<string, AbortController>()

async function run(
  event: IpcMainInvokeEvent,
  request: Pick<HarnessRequest, 'requestId' | 'revision' | 'modelId'>,
  action: (model: HarnessProvider, tools: SessionTool[], signal: AbortSignal) => Promise<unknown>
) {
  const sender = event.sender
  const id = `${sender.id}:${request.requestId}`
  if (requests.has(id)) {
    throw new Error('Request already running')
  }
  const controller = new AbortController()
  const abort = () => controller.abort()
  requests.set(id, controller)
  sender.once('destroyed', abort)
  sender.once('render-process-gone', abort)
  const navigation = ({
    isMainFrame,
    isSameDocument
  }: Electron.WebContentsDidStartNavigationEventParams) => {
    if (isMainFrame && !isSameDocument) {
      abort()
    }
  }
  sender.on('did-start-navigation', navigation)
  try {
    const config = withToolSettings(await readConfig())
    const model = config.models.find((item) => item.id === request.modelId)
    if (!model || config.revision !== request.revision) {
      throw new Error(`${AGENT_NAME} settings changed. Reopen the chat.`)
    }
    const signal = controller.signal
    signal.throwIfAborted()
    return await action(model, config.tools, signal)
  } finally {
    sender.off('did-start-navigation', navigation)
    sender.off('destroyed', abort)
    sender.off('render-process-gone', abort)
    requests.delete(id)
  }
}

async function runShell(
  request: Parameters<HarnessApi['shell']>[0],
  model: HarnessProvider,
  tools: SessionTool[],
  signal: AbortSignal
) {
  if (!availableHarnessTools(model, tools, { localWorkspace: true }).includes('shell')) {
    throw new Error('Shell is disabled')
  }
  const launch = request.protectedPaths?.length
    ? await projectShell(request.command, request.protectedPaths)
    : undefined
  const env = await worktreeTempEnv(request.workspace)
  return runFinchShell(request.workspace, request.command, signal, { launch, env })
}

export function registerHarnessHandlers(ipc: IpcHandleRegistrar): void {
  function handle(channel: string, listener: IpcHandleListener): void {
    ipc.handle(channel, (event, ...args) => {
      if (!isFullTrustWindowSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
        throw new Error('Untrusted sender')
      }
      return listener(event, ...args)
    })
  }
  handle('harness:load', async () => summary(await readConfig()))
  handle('harness:listModels', (_event, input) => listModels(input))
  handle('harness:save', (_event, input: HarnessInput) => saveConfig(input))
  handle('harness:runTurn', (event, request: FinchTurn) =>
    run(event, request, (model, tools, signal) =>
      desktopTurn(event.sender, request, signal, model, tools)
    )
  )
  handle('harness:toolResult', (event, id: string, sequence: number, result: FinchToolResult) =>
    finishTool(`${event.sender.id}:${id}`, sequence, result)
  )
  handle('harness:complete', (event, request: HarnessRequest) =>
    run(event, request, (model, tools, signal) =>
      complete(request, model, tools, signal, (part, phase) => {
        if (!signal.aborted) {
          event.sender.send('harness:text', request.requestId, part, phase)
        }
      }).then(({ snapshot, ...reply }) => ({ ...publicReply(reply), snapshot }))
    )
  )
  handle('harness:shell', (event, request: Parameters<HarnessApi['shell']>[0]) =>
    run(event, request, (model, tools, signal) => runShell(request, model, tools, signal))
  )
  handle('harness:cancel', (event, id: string) => requests.get(`${event.sender.id}:${id}`)?.abort())
  handle('harness:listSessions', (_event, scopePaths?: readonly string[]) =>
    listHarnessSessions(scopePaths)
  )
  handle('harness:loadSession', async (_event, sessionId: string) => {
    const saved = await loadHarnessSession(sessionId)
    return saved && { ...saved, messages: saved.messages.map(publicMessage) }
  })
  handle('harness:beginRewind', beginRewind)
  handle('harness:finishRewind', ({ sender }, token: string, commit: boolean) => {
    const finish = rewinds.get(`${sender.id}:${token}`)
    if (!finish) {
      throw new Error('Finch rewind expired. Reopen the session.')
    }
    return finish(commit === true)
  })
  handle(
    'harness:renameSession',
    (_event, sessionId: string, title: string, source?: HarnessTitleSource, revision?: string) =>
      renameHarnessSession(sessionId, title, source, undefined, revision)
  )
  handle('harness:deleteSession', async (_event, sessionId: string, revision: string) => {
    if (!revision) {
      throw new Error('Refresh Finch history before deleting.')
    }
    const release = reserveSession(sessionId)
    try {
      return await deleteHarnessSession(sessionId, undefined, revision)
    } finally {
      release()
    }
  })
}
