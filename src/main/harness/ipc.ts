import { AGENT_NAME } from '../../shared/app-lifecycle/identity/app-identity'
import type { IpcMainInvokeEvent } from 'electron'
import {
  availableHarnessTools,
  type HarnessApi,
  type HarnessInput,
  type HarnessRequest
} from '../../shared/harness'
import type { HarnessSessionSaveInput, HarnessTitleSource } from '../../shared/harness-history'
import { isFullTrustWindowSender } from '../window/app-window-registry'
import type { IpcHandleRegistrar, IpcHandleListener } from '../ipc/lazy-ipc-group'
import { readConfig, saveConfig, summary, withToolSettings } from './config'
import { listModels } from './model-catalog'
import { projectShell } from './project-shell'
import { complete } from './completion'
import { worktreeTempEnv } from '../workspaces/worktree-temp'
import { overlayEnvironmentVariables } from '../../shared/shell/launch/environment-overlay'
import {
  deleteHarnessSession,
  listHarnessSessions,
  loadHarnessSession,
  renameHarnessSession,
  saveHarnessSession
} from './history'

const requests = new Map<string, AbortController>()

async function run(
  event: IpcMainInvokeEvent,
  request: HarnessRequest | Parameters<HarnessApi['shell']>[0]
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
  try {
    const config = withToolSettings(await readConfig())
    const model = config.models.find((item) => item.id === request.modelId)
    if (!model || config.revision !== request.revision) {
      throw new Error(`${AGENT_NAME} settings changed. Reopen the chat.`)
    }
    const signal = controller.signal
    signal.throwIfAborted()
    if ('command' in request) {
      if (!availableHarnessTools(model, config.tools, { localWorkspace: true }).includes('shell')) {
        throw new Error('Shell is disabled')
      }
      const { execFileCapture } =
        await import('../git/command-runner/process-capture/exec-file-capture')
      const { getWindowsPowerShellPath } =
        await import('../providers/shell-launch/windows/pwsh-install-candidates')
      const windows = process.platform === 'win32'
      const temp = await worktreeTempEnv(request.workspace)
      const shell = request.protectedPaths?.length
        ? await projectShell(request.command, request.protectedPaths)
        : windows
          ? {
              file: getWindowsPowerShellPath(process.env),
              args: ['-NoProfile', '-NonInteractive', '-Command', request.command]
            }
          : { file: '/bin/sh', args: ['-c', request.command] }
      const result = await execFileCapture(shell.file, shell.args, {
        cwd: request.workspace,
        env: temp && overlayEnvironmentVariables(process.env, temp, process.platform),
        signal,
        timeout: 60000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        encoding: 'utf8'
      })
      return ['Exit 0', result.stdout, result.stderr].filter(Boolean).join('\n')
    }
    return await complete(request, model, config.tools, signal, (part, phase) => {
      if (!signal.aborted) {
        sender.send('harness:text', request.requestId, part, phase)
      }
    })
  } finally {
    sender.off('destroyed', abort)
    sender.off('render-process-gone', abort)
    requests.delete(id)
  }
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
  handle('harness:complete', run)
  handle('harness:shell', run)
  handle('harness:cancel', (event, id: string) => requests.get(`${event.sender.id}:${id}`)?.abort())
  handle('harness:listSessions', (_event, scopePaths?: readonly string[]) =>
    listHarnessSessions(scopePaths)
  )
  handle('harness:loadSession', (_event, sessionId: string) => loadHarnessSession(sessionId))
  handle('harness:saveSession', (_event, input: HarnessSessionSaveInput) =>
    saveHarnessSession(input)
  )
  handle(
    'harness:renameSession',
    (_event, sessionId: string, title: string, source?: HarnessTitleSource) =>
      renameHarnessSession(sessionId, title, source)
  )
  handle('harness:deleteSession', (_event, sessionId: string) => deleteHarnessSession(sessionId))
}
