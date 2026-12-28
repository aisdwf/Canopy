import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  HARNESS_SESSIONS_CHANGED_EVENT,
  type HarnessSessionSaveInput
} from '../../../../../shared/harness-history'
import { requestSnapshot, stepDuration } from './harness-observation'
import { inferenceMetrics } from '../../../../../shared/native-chat/context-inspection'
import type { SessionStore } from './harness-store'

const saveQueues = new Map<string, Promise<void>>()

function emitHarnessSessionsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(HARNESS_SESSIONS_CHANGED_EVENT))
  }
}

export function persistHarnessSession(args: {
  sessionId: string
  store: SessionStore
  worktree: Worktree
  executionHostId?: string
  modelName?: string
}): void {
  const api = window.api.harness
  const root = workspaceFileRoot(args.worktree)
  if (!api?.saveSession || !root) {
    return
  }
  const state = args.store.getState()
  const payload: HarnessSessionSaveInput = {
    sessionId: args.sessionId,
    workspace: root,
    worktreeId: args.worktree.id,
    executionHostId: args.executionHostId ?? args.worktree.hostId ?? 'local',
    branch:
      !args.worktree.unverified && root === args.worktree.path ? args.worktree.branch : undefined,
    modelId: state.modelId,
    modelName: args.modelName,
    thinking: state.thinking,
    permissionMode: state.permissionMode,
    steps: state.steps,
    messages: state.messages
  }
  const previous = saveQueues.get(args.sessionId) ?? Promise.resolve()
  const next = previous
    .then(() => api.saveSession(payload))
    .then(() => {
      emitHarnessSessionsChanged()
    })
    .catch((error) => {
      console.warn('[harness] failed to persist session', error)
    })
  saveQueues.set(args.sessionId, next)
  void next.finally(() => {
    if (saveQueues.get(args.sessionId) === next) {
      saveQueues.delete(args.sessionId)
    }
  })
}

export async function hydrateHarnessSession(sessionId: string, store: SessionStore): Promise<void> {
  const api = window.api.harness
  if (!api?.loadSession) {
    store.setState({ hydrated: true, hydrating: false })
    return
  }
  const initial = store.getState()
  if (initial.hydrated || initial.hydrating || initial.messages.length > 0 || initial.running) {
    return
  }
  store.setState({ hydrating: true })
  try {
    const saved = await api.loadSession(sessionId)
    const current = store.getState()
    if (!saved || current.messages.length > 0 || current.running) {
      return
    }
    const steps = saved.steps ?? []
    const last = steps.findLastIndex((step) => step.status === 'ok')
    const timings: typeof current.timings = []
    let elapsedMs = 0
    for (const [i, step] of steps.entries()) {
      if (steps[i - 1]?.turn !== step.turn) {
        elapsedMs = 0
      }
      elapsedMs += stepDuration(step)
      const reply = saved.messages[step.end]
      if (reply?.role === 'assistant' && !reply.tool_calls?.length) {
        timings[step.end] = {
          elapsedMs,
          tokensPerSecond: inferenceMetrics({ ...step, entries: [] }).speed
        }
      }
    }
    store.setState({
      steps,
      timings,
      snapshot: last !== -1 ? requestSnapshot(steps, saved.messages, last) : undefined,
      modelId: saved.modelId,
      thinking: saved.thinking,
      permissionMode: saved.permissionMode,
      messages: saved.messages,
      epoch: current.epoch + 1
    })
  } catch (error) {
    console.warn('[harness] failed to load session', error)
  } finally {
    store.setState({ hydrated: true, hydrating: false })
  }
}
