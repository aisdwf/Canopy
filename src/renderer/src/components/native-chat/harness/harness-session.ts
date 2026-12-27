import type { Repo } from '../../../../../shared/repository/repo-types'
import { workflowContext } from './workflow-repositories'
import { executeWorkflowTool } from './workflow-tools'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { createStore } from 'zustand/vanilla'
import { buildWorkspaceFileContext } from '@/runtime/files/workspace-file-host-routing'
import { getConnectionId } from '@/lib/workspace/ownership/connection-context'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  availableHarnessTools,
  type HarnessMessage,
  type HarnessModel
} from '../../../../../shared/harness'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { bounded, executeTool, readProjectInstructions } from './harness-tools'

type Session = {
  modelId?: string
  messages: HarnessMessage[]
  partial: string
  error: string
  running?: AbortController
  activeTool?: string
  approval?: { description: string; answer: (accepted: boolean) => void }
}

export function createHarnessSession() {
  return createStore<Session>(() => ({ messages: [], partial: '', error: '' }))
}
type SessionStore = ReturnType<typeof createHarnessSession>

function requestApproval(
  store: SessionStore,
  signal: AbortSignal,
  description: string
): Promise<boolean> {
  signal.throwIfAborted()
  return new Promise((resolve) => {
    const answer = (accepted: boolean): void => {
      store.setState({ approval: undefined })
      resolve(accepted)
    }
    store.setState({ approval: { description, answer } })
  })
}

export async function sendTurn(
  store: SessionStore,
  worktree: Worktree,
  model: HarnessModel,
  draft: string,
  revision: string,
  repos: readonly Repo[]
): Promise<void> {
  const { messages: prior, running } = store.getState()
  const root = workspaceFileRoot(worktree)
  if (running || !draft.trim() || !root) {
    return
  }
  const controller = new AbortController()
  const { signal } = controller
  let messages: HarnessMessage[] = [...prior, { role: 'user', content: draft.trim() }]
  const update = store.setState
  update({ messages, modelId: model.id, partial: '', error: '', running: controller })
  const api = window.api.harness
  const request = {
    requestId: createNonSecureContextUuid(),
    workspace: root,
    modelId: model.id,
    revision
  }
  const cancel = () => {
    store.getState().approval?.answer(false)
    void api.cancel(request.requestId).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  const unsubscribe = api.onText((id, text) => {
    if (id === request.requestId && !signal.aborted) {
      update((state) => ({ partial: state.partial + text }))
    }
  })
  try {
    const files = buildWorkspaceFileContext(worktree.id, root, worktree.runtimeOwnerEnvironmentId)
    if (
      files.target.kind === 'local' &&
      (getConnectionId(worktree.id) === undefined ||
        (worktree.hostId && worktree.hostId !== 'local' && !files.connectionId))
    ) {
      throw new Error('Workspace host unavailable')
    }
    const localWorkspace =
      files.target.kind === 'local' && !files.connectionId && !isWslUncPath(root)
    const enabled = availableHarnessTools(model.tools, localWorkspace)
    const workflow = workflowContext(worktree, repos)
    const context = {
      workflow,
      localWorkspace,
      branch: !worktree.unverified && root === worktree.path ? worktree.branch : undefined,
      instructions: enabled.includes('read')
        ? await readProjectInstructions(files, root)
        : undefined
    }
    for (let round = 0; round < 20; round++) {
      signal.throwIfAborted()
      const reply = await api.complete({ ...request, ...context, messages })
      signal.throwIfAborted()
      messages = [...messages, reply]
      update({ messages, partial: '' })
      if (!reply.tool_calls?.length) {
        return
      }
      for (const call of reply.tool_calls) {
        update({ activeTool: call.function.name })
        let content: string
        try {
          content = await executeTool(call, {
            root,
            files,
            enabled: [...enabled, ...(workflow?.tools ?? [])],
            workflow: (name, args, approve) =>
              executeWorkflowTool({
                name,
                args,
                worktree,
                repos,
                workflow,
                files,
                signal,
                approve
              }),
            signal,
            shell: (command) => api.shell({ ...request, command }),
            approve: (description) => requestApproval(store, signal, description)
          })
        } catch (error) {
          content = `Error: ${errorMessage(error)}`
        }
        messages = [...messages, { role: 'tool', tool_call_id: call.id, content: bounded(content) }]
        update({ messages, activeTool: undefined })
      }
    }
    throw new Error('Tool round limit reached (20)')
  } catch (error) {
    update({ error: signal.aborted ? 'stopped' : errorMessage(error) })
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', cancel)
    update({ running: undefined, activeTool: undefined, approval: undefined })
  }
}
