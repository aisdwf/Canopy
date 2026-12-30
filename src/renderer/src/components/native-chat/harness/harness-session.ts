import { effectiveFinchPermission, executeTool, type HarnessPermissionMode } from './harness-tools'
import { notifyHarnessCompletion } from './harness-completion-attention'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { executeProjectTool } from './project-tools'
import { executeWorkflowTool } from './workflow-tools'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { FinchEvent, FinchToolResult } from '../../../../../shared/finch-turn'
import type { HarnessConfig, HarnessMessage, HarnessModel } from '../../../../../shared/harness'
import {
  emitHarnessSessionsChanged,
  recoverHarnessTurn,
  sessionPayload,
  syncOpenHarnessTabTitles,
  renameHarnessSessionTitle,
  summarizeFirstMessageTitle
} from './harness-session-persistence'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { prepareHarnessWorkspace, projectFiles } from './harness-workspace'
import { checkProjectWrite, protectedProjectPaths, projectContext } from './project-scope'
import { deriveHarnessSessionTitle } from '../../../../../shared/harness-history'
import { requestApproval, type SessionStore } from './harness-store'

export { createHarnessSession, type SessionStore } from './harness-store'

export async function sendTurn(
  sessionId: string,
  store: SessionStore,
  worktree: Worktree,
  model: HarnessModel,
  draft: string,
  config: HarnessConfig,
  repos: readonly Repo[],
  executionHostId?: string,
  submission?: { images?: string[]; accepted: () => void; parentPermission?: HarnessPermissionMode }
): Promise<void> {
  const initial = store.getState()
  const { messages: prior, snapshot: lastSnapshot, modelId, thinking, permissionMode } = initial
  const root = workspaceFileRoot(worktree)
  if (
    initial.running ||
    initial.rewinding ||
    (!draft.trim() && !submission?.images?.length) ||
    !root ||
    initial.hydrating ||
    initial.hydrationFailed
  ) {
    return
  }
  const controller = new AbortController()
  const startedAt = performance.now()
  const { signal } = controller
  const messages: HarnessMessage[] = [
    ...prior,
    {
      role: 'user',
      content: draft.trim(),
      ...(submission?.images?.length ? { images: submission.images } : {})
    }
  ]
  const update = store.setState
  const override = modelId === model.id ? thinking : undefined
  const permission = effectiveFinchPermission(
    modelId || prior.length ? permissionMode : (config.defaultPermission ?? 'ask'),
    submission?.parentPermission
  )
  const modelName = model.displayName || model.model
  const title = initial.title || deriveHarnessSessionTitle(messages)
  update({
    title,
    messages,
    modelId: model.id,
    snapshot: modelId === model.id ? lastSnapshot : undefined,
    thinking: override,
    permissionMode: permission,
    partial: '',
    error: '',
    live: { phase: 'prepare', startedAt },
    turnStartedAt: Date.now(),
    running: controller
  })
  const api = window.api.harness
  const request = {
    requestId: createNonSecureContextUuid(),
    workspace: root,
    modelId: model.id,
    revision: config.revision
  }
  const shellRequestId = createNonSecureContextUuid()
  const cancel = () => {
    void api.cancel(shellRequestId).catch(() => {})
    store.getState().approval?.answer(false)
    void api.cancel(request.requestId).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  let unsubscribe: (() => void) | undefined
  let toolTask: Promise<void> | undefined
  let started = false
  try {
    const { files, enabled, context } = await prepareHarnessWorkspace(
      worktree,
      root,
      repos,
      model,
      config,
      sessionId
    )
    const { workflow, localWorkspace } = context
    const execute = async ({ call, sequence }: Extract<FinchEvent, { type: 'tool' }>) => {
      const tool = call.function.name
      const toolStart = performance.now()
      const result: FinchToolResult = { content: '', status: 'ok', approvalMs: 0 }
      update({ activeTool: tool, live: { phase: 'tool', tool, startedAt: toolStart } })
      try {
        result.content = await executeTool(call, {
          root,
          files,
          enabled,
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
          project: (args, approve) =>
            executeProjectTool({
              args,
              worktree,
              sessionId,
              enabled,
              approve,
              signal,
              sendTurn,
              permissionMode: permission
            }),
          checkWrite: (path) => checkProjectWrite(worktree, path),
          selectTarget: (target, write) => projectFiles(worktree, target, write),
          onChange: (change, owner, target) =>
            update((state) => ({
              changes: [...state.changes, { ...change, turn: prior.length, files: owner, target }]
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
          shell: (command) => {
            const protectedPaths = protectedProjectPaths(worktree)
            return api.shell({ ...request, requestId: shellRequestId, command, protectedPaths })
          },
          approve: async (description) => {
            signal.throwIfAborted()
            const wait = performance.now()
            update({ live: { phase: 'approval', tool, startedAt: wait } })
            const accepted = await requestApproval(store, description)
            result.approvalMs += performance.now() - wait
            if (!accepted) {
              result.status = 'denied'
            }
            update({ live: { phase: 'tool', tool, startedAt: toolStart + result.approvalMs } })
            return accepted
          }
        })

        if (workflow) {
          result.stage = workflow.stage
        }
        if (tool === 'project' && context.project) {
          result.project = projectContext(worktree, sessionId)
        }
      } catch (error) {
        result.status = signal.aborted ? 'cancelled' : 'error'
        result.content = `Error: ${errorMessage(error)}`
      }
      if (!signal.aborted) {
        await api.toolResult(request.requestId, sequence, result)
      }
    }
    signal.throwIfAborted()
    unsubscribe = api.onTurn((id, event) => {
      if (id !== request.requestId) {
        return
      }
      switch (event.type) {
        case 'started':
          started = true
          submission?.accepted()
          if (!prior.length) {
            syncOpenHarnessTabTitles(sessionId, title)
          }
          emitHarnessSessionsChanged()
          break
        case 'waiting':
          update({ live: { phase: 'waiting', startedAt: performance.now() } })
          break
        case 'delta':
          if (signal.aborted) {
            return
          }
          update((state) => ({
            partial: state.partial + event.text,
            live:
              event.phase && event.phase !== state.live?.phase
                ? { phase: event.phase, startedAt: performance.now() }
                : state.live
          }))
          break
        case 'tool':
          if (signal.aborted) {
            return
          }
          toolTask = execute(event).catch(() => controller.abort())
          break
        case 'step':
          update((state) => {
            const timings = state.timings.slice()
            if (event.timing) {
              timings[event.step.end] = event.timing
            }
            return {
              messages: event.message ? [...state.messages, event.message] : state.messages,
              steps: [...state.steps, event.step],
              partial: '',
              snapshot: event.snapshot ?? state.snapshot,
              live: undefined,
              timings
            }
          })
          break
        case 'result':
          update((state) => ({
            messages: [...state.messages, event.message],
            steps: [...state.steps.slice(0, -1), event.step],
            live: undefined,
            activeTool: undefined
          }))
          break
      }
    })
    const historyRevision = await api.runTurn({
      ...request,
      ...context,
      thinking: override,
      session: sessionPayload({ sessionId, store, worktree, executionHostId, modelName }, root)
    })
    update({ historyRevision })
    if (!signal.aborted) {
      notifyHarnessCompletion(worktree, sessionId, request.requestId, files.target)
    }
    const source = store.getState().titleSource
    if (!signal.aborted && !prior.length && (!source || source === 'auto')) {
      summarizeFirstMessageTitle({
        sessionId,
        store,
        model,
        revision: config.revision,
        workspace: root,
        firstUserMessage: draft.trim() || store.getState().messages.at(-1)?.content || '',
        localWorkspace
      })
    }
  } catch (error) {
    if (!started) {
      update({
        messages: prior,
        title: initial.title,
        modelId,
        thinking,
        permissionMode,
        snapshot: lastSnapshot
      })
    } else if (!(await recoverHarnessTurn(sessionId, store, error))) {
      return
    }
    update({ error: signal.aborted ? 'stopped' : errorMessage(error) })
  } finally {
    unsubscribe?.()
    await toolTask
    signal.removeEventListener('abort', cancel)
    update({
      live: undefined,
      running: undefined,
      turnStartedAt: undefined,
      activeTool: undefined,
      approval: undefined,
      partial: ''
    })
    emitHarnessSessionsChanged()
  }
}
