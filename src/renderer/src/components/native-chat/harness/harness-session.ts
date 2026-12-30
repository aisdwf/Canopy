import type { Repo } from '../../../../../shared/repository/repo-types'
import { executeProjectTool } from './project-tools'
import { executeWorkflowTool } from './workflow-tools'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import type { Worktree } from '../../../../../shared/worktree/types'
import { inferenceMetrics } from '../../../../../shared/native-chat/context-inspection'
import {
  usesQwen38,
  type HarnessConfig,
  type HarnessMessage,
  type HarnessModel
} from '../../../../../shared/harness'
import {
  persistHarnessSession,
  renameHarnessSessionTitle,
  summarizeFirstMessageTitle
} from './harness-session-persistence'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { bounded, prepareHarnessWorkspace, projectFiles } from './harness-workspace'
import { checkProjectWrite, protectedProjectPaths } from './project-scope'
import { executeTool, lookupKey } from './harness-tools'
import type { HarnessStep, HarnessToolRun } from '../../../../../shared/harness-history'
import { observedRequest } from './harness-observation'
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
    live: { phase: 'prepare', startedAt },
    running: controller
  })
  persist()
  const api = window.api.harness
  const request = {
    requestId: createNonSecureContextUuid(),
    workspace: root,
    modelId: model.id,
    revision: config.revision
  }
  const cancel = () => {
    store.getState().approval?.answer(false)
    void api.cancel(request.requestId).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  let nextStepAt = startedAt
  let pending: HarnessStep | undefined
  const recordTool = (run: HarnessToolRun) => {
    update(({ steps }) => {
      const step = steps.at(-1)
      if (!step) {
        return { messages }
      }
      return {
        messages,
        activeTool: undefined,
        live: undefined,
        steps: [...steps.slice(0, -1), { ...step, tools: [...step.tools, run] }]
      }
    })
    persist()
  }
  const unsubscribe = api.onText((id, text, phase) => {
    if (id === request.requestId && !signal.aborted) {
      update((state) => ({
        partial: state.partial + text,
        live:
          phase && phase !== state.live?.phase
            ? { phase, startedAt: performance.now() }
            : state.live
      }))
    }
  })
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
    const lookups = usesQwen38(model) ? new Set<string>() : undefined
    let issueImage: string | undefined
    let repeatedRounds = 0
    while (true) {
      signal.throwIfAborted()
      const finishWithResults = repeatedRounds >= 2
      const requestedAt = performance.now()
      pending = {
        turn: prior.length,
        end: messages.length,
        model: modelName,
        status: 'ok',
        elapsedMs: 0,
        preparationMs: requestedAt - nextStepAt,
        tools: [],
        windowTokens: model.contextWindow
      }
      update({ live: { phase: 'waiting', startedAt: requestedAt } })
      const { snapshot, ...reply } = await api.complete({
        ...request,
        ...context,
        thinking: override,
        messages,
        issueImage,
        finishWithResults
      })
      issueImage = undefined
      signal.throwIfAborted()
      if (finishWithResults && reply.tool_calls?.length) {
        throw new Error('Model repeated lookups after tools were disabled')
      }
      const steps = store.getState().steps
      const step = {
        ...pending,
        ...observedRequest(snapshot, steps, messages[prior.length]),
        windowTokens: model.contextWindow ?? snapshot.windowTokens,
        elapsedMs: performance.now() - requestedAt
      }
      pending = undefined
      const completed = { steps: [...steps, step], live: undefined, snapshot, partial: '' }
      messages = [...messages, reply]
      if (!reply.tool_calls?.length) {
        const timings = store.getState().timings.slice()
        timings[messages.length - 1] = {
          elapsedMs: performance.now() - startedAt,
          tokensPerSecond: inferenceMetrics(snapshot).speed,
          finishedAt: Date.now()
        }
        update({ messages, timings, ...completed })
        const currentTitleSource = store.getState().titleSource
        if (prior.length === 0 && (!currentTitleSource || currentTitleSource === 'auto')) {
          summarizeFirstMessageTitle({
            sessionId,
            store,
            model,
            revision: config.revision,
            workspace: root,
            firstUserMessage: draft.trim(),
            localWorkspace
          })
        }
        return
      }
      update({ messages, ...completed })
      nextStepAt = performance.now()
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
          recordTool({ elapsedMs: 0, approvalMs: 0, status: 'skipped' })
          continue
        }
        onlyRepeats = false
        if (!key) {
          lookups?.clear()
        }
        const toolStart = performance.now()
        const tool = call.function.name
        const run: HarnessToolRun = { status: 'ok', elapsedMs: 0, approvalMs: 0 }
        update({ activeTool: tool, live: { phase: 'tool', tool, startedAt: toolStart } })
        let content: string
        try {
          content = await executeTool(call, {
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
              executeProjectTool({ args, worktree, sessionId, enabled, approve, signal, sendTurn }),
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
                config,
                enabled,
                vision: model.vision === true && !issueImage,
                onImage: (image) => {
                  issueImage = image
                },
                files,
                signal,
                approve
              }),
            signal,
            shell: (command) => {
              const protectedPaths = protectedProjectPaths(worktree)
              return api.shell({ ...request, command, protectedPaths })
            },
            approve: async (description, details) => {
              const wait = performance.now()
              update({ live: { phase: 'approval', tool, startedAt: wait } })
              const accepted = await requestApproval(store, description, details)
              run.approvalMs += performance.now() - wait
              if (!accepted) {
                run.status = 'denied'
              }
              update({ live: { phase: 'tool', tool, startedAt: toolStart + run.approvalMs } })
              return accepted
            }
          })
          if (key) {
            lookups?.add(key)
          }
        } catch (error) {
          run.status = 'error'
          content = `Error: ${errorMessage(error)}`
        }
        messages = [...messages, { role: 'tool', tool_call_id: call.id, content: bounded(content) }]
        run.elapsedMs = performance.now() - toolStart
        if (signal.aborted) {
          run.status = 'cancelled'
        }
        nextStepAt += run.elapsedMs
        recordTool(run)
      }
      repeatedRounds = onlyRepeats ? repeatedRounds + 1 : 0
    }
  } catch (error) {
    if (pending) {
      pending.status = signal.aborted ? 'cancelled' : 'error'
      pending.elapsedMs = Math.max(0, performance.now() - nextStepAt - pending.preparationMs)
      update({ steps: [...store.getState().steps, pending] })
    }
    update({ error: signal.aborted ? 'stopped' : errorMessage(error) })
  } finally {
    unsubscribe()
    signal.removeEventListener('abort', cancel)
    update({ live: undefined, running: undefined, activeTool: undefined, approval: undefined })
    persist()
  }
}
