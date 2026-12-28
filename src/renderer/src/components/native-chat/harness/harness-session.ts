import type { Repo } from '../../../../../shared/repository/repo-types'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { workflowContext } from './workflow-repositories'
import { executeWorkflowTool } from './workflow-tools'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { createStore } from 'zustand/vanilla'
import { buildWorkspaceFileContext } from '@/runtime/files/workspace-file-host-routing'
import { getConnectionId } from '@/lib/workspace/ownership/connection-context'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import { inferenceMetrics } from '../../../../../shared/native-chat/context-inspection'
import {
  availableHarnessTools,
  usesQwen38,
  type HarnessCall,
  type HarnessMessage,
  type HarnessModel,
  type HarnessSnapshot,
  type ThinkingMode
} from '../../../../../shared/harness'
import {
  normalizeHarnessSessionTitle,
  type HarnessTitleSource
} from '../../../../../shared/harness-history'
import {
  persistHarnessSession,
  renameHarnessSessionTitle
} from './harness-session-persistence'
import { errorMessage } from '../../../../../shared/errors/error-message'
import {
  bounded,
  executeTool,
  readProjectInstructions,
  type HarnessPermissionMode
} from './harness-tools'
import type { HarnessChange } from './harness-rewind'

type Session = {
  title?: string
  titleSource?: HarnessTitleSource
  modelId?: string
  thinking?: ThinkingMode
  permissionMode: HarnessPermissionMode
  changes: HarnessChange[]
  rewinding?: boolean
  hydrating?: boolean
  hydrated?: boolean
  returnedPrompt?: string
  epoch: number
  messages: HarnessMessage[]
  snapshot?: HarnessSnapshot
  timings: NativeChatMessage['responseTiming'][]
  partial: string
  error: string
  running?: AbortController
  activeTool?: string
  approval?: { description: string; answer: (accepted: boolean) => void }
}

export function createHarnessSession() {
  return createStore<Session>(() => ({
    permissionMode: 'ask',
    messages: [],
    timings: [],
    changes: [],
    epoch: 0,
    partial: '',
    error: ''
  }))
}
export type SessionStore = ReturnType<typeof createHarnessSession>

export function harnessFiles(worktree: Worktree, root: string) {
  const files = buildWorkspaceFileContext(worktree.id, root, worktree.runtimeOwnerEnvironmentId)
  if (
    files.target.kind === 'local' &&
    (getConnectionId(worktree.id) === undefined ||
      (worktree.hostId && worktree.hostId !== 'local' && !files.connectionId))
  ) {
    throw new Error('Workspace host unavailable')
  }
  return files
}

function lookupKey(call: HarnessCall): string | undefined {
  const { name, arguments: raw } = call.function
  if (!['ls', 'find', 'grep', 'read'].includes(name)) {
    return undefined
  }
  try {
    const args = JSON.parse(raw || '{}')
    return name + JSON.stringify(args, Object.keys(args).sort())
  } catch {
    return undefined
  }
}

function requestApproval(store: SessionStore, description: string): Promise<boolean> {
  return new Promise((resolve) => {
    const answer = (accepted: boolean): void => {
      store.setState({ approval: undefined })
      resolve(accepted)
    }
    store.setState({ approval: { description, answer } })
  })
}

function summarizeFirstMessageTitle(args: {
  sessionId: string
  store: SessionStore
  model: HarnessModel
  revision: string
  workspace: string
  firstUserMessage: string
  localWorkspace: boolean
}): void {
  const api = window.api.harness
  if (!api?.complete) {
    return
  }
  const prompt = [
    '请把下面用户的第一条消息总结为一个简短的会话标题。',
    '要求：只输出标题本身，不要引号、句号或解释；中文不超过 18 字，英文不超过 8 个单词。',
    '',
    args.firstUserMessage.slice(0, 1000)
  ].join('\n')
  void api
    .complete({
      requestId: createNonSecureContextUuid(),
      workspace: args.workspace,
      modelId: args.model.id,
      revision: args.revision,
      localWorkspace: args.localWorkspace,
      finishWithResults: true,
      thinking: 'nothink',
      messages: [{ role: 'user', content: prompt }]
    })
    .then(async (reply) => {
      const current = args.store.getState()
      if (current.titleSource && current.titleSource !== 'auto') {
        return
      }
      const candidate = normalizeHarnessSessionTitle(reply.content?.split('\n')[0] ?? '')
      if (!candidate || candidate.length > 60) {
        return
      }
      await renameHarnessSessionTitle({
        sessionId: args.sessionId,
        title: candidate,
        source: 'model',
        store: args.store
      })
    })
    .catch(() => {})
}

export async function sendTurn(
  sessionId: string,
  store: SessionStore,
  worktree: Worktree,
  model: HarnessModel,
  draft: string,
  revision: string,
  repos: readonly Repo[],
  executionHostId?: string
): Promise<void> {
  const {
    messages: prior,
    snapshot: lastSnapshot,
    running,
    rewinding,
    modelId,
    thinking,
    permissionMode
  } = store.getState()
  const root = workspaceFileRoot(worktree)
  if (running || rewinding || !draft.trim() || !root) {
    return
  }
  const controller = new AbortController()
  const startedAt = performance.now()
  const { signal } = controller
  let messages: HarnessMessage[] = [...prior, { role: 'user', content: draft.trim() }]
  const update = store.setState
  const override = modelId === model.id ? thinking : undefined
  const permission = modelId === model.id ? permissionMode : 'ask'
  const modelName = model.displayName || model.model
  const persist = (): void => {
    persistHarnessSession({ sessionId, store, worktree, executionHostId, modelName })
  }
  update({
    messages,
    modelId: model.id,
    snapshot: modelId === model.id ? lastSnapshot : undefined,
    thinking: override,
    permissionMode: permission,
    partial: '',
    error: '',
    running: controller
  })
  persist()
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
    const files = harnessFiles(worktree, root)
    const localWorkspace =
      files.target.kind === 'local' && !files.connectionId && !isWslUncPath(root)
    const enabled = availableHarnessTools(model.tools, localWorkspace)
    const workflow = workflowContext(worktree, repos)
    const entries = enabled.includes('read')
      ? await readRuntimeDirectory(files, root, { followSymlinks: false })
      : []
    const svnWorkingCopy =
      !files.connectionId &&
      !isWslUncPath(root) &&
      entries.some((entry) => entry.name === '.svn' && entry.isDirectory && !entry.isSymlink)
    const context = {
      workflow,
      svnWorkingCopy,
      thinking: override,
      localWorkspace,
      branch: !worktree.unverified && root === worktree.path ? worktree.branch : undefined,
      instructions: enabled.includes('read')
        ? await readProjectInstructions(files, root, entries)
        : undefined
    }
    const lookups = usesQwen38(model) ? new Set<string>() : undefined
    let repeatedRounds = 0
    while (true) {
      signal.throwIfAborted()
      const finishWithResults = repeatedRounds >= 2
      const { snapshot, ...reply } = await api.complete({
        ...request,
        ...context,
        messages,
        finishWithResults
      })
      signal.throwIfAborted()
      if (finishWithResults && reply.tool_calls?.length) {
        throw new Error('Model repeated lookups after tools were disabled')
      }
      messages = [...messages, reply]
      if (!reply.tool_calls?.length) {
        const timings = store.getState().timings.slice()
        timings[messages.length - 1] = {
          elapsedMs: performance.now() - startedAt,
          tokensPerSecond: inferenceMetrics(snapshot).speed,
          finishedAt: Date.now()
        }
        update({ messages, timings, snapshot, partial: '' })
        const currentTitleSource = store.getState().titleSource
        if (prior.length === 0 && (!currentTitleSource || currentTitleSource === 'auto')) {
          summarizeFirstMessageTitle({
            sessionId,
            store,
            model,
            revision,
            workspace: root,
            firstUserMessage: draft.trim(),
            localWorkspace
          })
        }
        return
      }
      update({ messages, snapshot, partial: '' })
      persist()
      let onlyRepeats = true
      for (const call of reply.tool_calls) {
        const key = lookups && lookupKey(call)
        if (key && lookups?.has(key)) {
          messages = [
            ...messages,
            {
              role: 'tool',
              tool_call_id: call.id,
              content: '本轮已有相同查询的结果。请使用上文结果，或调整查询参数。'
            }
          ]
          update({ messages })
          persist()
          continue
        }
        onlyRepeats = false
        if (!key) {
          lookups?.clear()
        }
        update({ activeTool: call.function.name })
        let content: string
        try {
          content = await executeTool(call, {
            root,
            files,
            enabled: [
              ...enabled,
              'set_title',
              ...(workflow?.tools ?? []),
              ...(svnWorkingCopy ? ['svn' as const] : [])
            ],
            permissionMode: permission,
            onSetTitle: async (title) => {
              const next = await renameHarnessSessionTitle({
                sessionId,
                title,
                source: 'agent',
                store
              })
              return next ? `标题已更新为：${next}` : '标题不能为空'
            },
            onChange: (change) =>
              update((state) => ({
                changes: [...state.changes, { ...change, turn: prior.length, files }]
              })),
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
            approve: (description) => requestApproval(store, description)
          })
          if (key) {
            lookups?.add(key)
          }
        } catch (error) {
          content = `Error: ${errorMessage(error)}`
        }
        messages = [...messages, { role: 'tool', tool_call_id: call.id, content: bounded(content) }]
        update({ messages, activeTool: undefined })
        persist()
      }
      repeatedRounds = onlyRepeats ? repeatedRounds + 1 : 0
    }
  } catch (error) {
    update({ error: signal.aborted ? 'stopped' : errorMessage(error) })
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', cancel)
    update({ running: undefined, activeTool: undefined, approval: undefined })
    persist()
  }
}
