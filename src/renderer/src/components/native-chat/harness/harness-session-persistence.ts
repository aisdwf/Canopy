import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { HarnessModel } from '../../../../../shared/harness'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { useAppStore } from '@/store/index'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  HARNESS_SESSIONS_CHANGED_EVENT,
  normalizeHarnessSessionTitle,
  type HarnessSessionSaveInput,
  type HarnessTitleSource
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

export function syncOpenHarnessTabTitles(sessionId: string, title: string): void {
  const normalized = normalizeHarnessSessionTitle(title)
  if (!normalized) {
    return
  }
  const state = useAppStore.getState()
  for (const tabs of Object.values(state.unifiedTabsByWorktree)) {
    for (const tab of tabs) {
      if (
        tab.agentSessionAgent === 'harness' &&
        tab.entityId === sessionId &&
        tab.label !== normalized
      ) {
        state.setTabLabel(tab.id, normalized)
      }
    }
  }
}

export async function renameHarnessSessionTitle(args: {
  sessionId: string
  title: string
  source?: HarnessTitleSource
  store?: SessionStore
}): Promise<string | null> {
  const normalized = normalizeHarnessSessionTitle(args.title)
  if (!normalized) {
    return null
  }
  const source: HarnessTitleSource = args.source ?? 'user'
  args.store?.setState({ title: normalized, titleSource: source })
  syncOpenHarnessTabTitles(args.sessionId, normalized)
  const api = window.api.harness
  if (!api?.renameSession) {
    return normalized
  }
  const updated = await api.renameSession(args.sessionId, normalized, source)
  emitHarnessSessionsChanged()
  return updated?.title ?? normalized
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
    ...(state.title ? { title: state.title } : {}),
    ...(state.titleSource ? { titleSource: state.titleSource } : {}),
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
    messages: state.messages,
    timings: state.timings.map((item) => item ?? null)
  }
  const previous = saveQueues.get(args.sessionId) ?? Promise.resolve()
  const next = previous
    .then(() => api.saveSession(payload))
    .then((saved) => {
      if (saved?.title && !args.store.getState().title) {
        args.store.setState({ title: saved.title, titleSource: saved.titleSource })
      }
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
    const savedTimings = saved.timings?.map((item) => item ?? undefined) ?? []
    const timings: typeof current.timings = savedTimings.slice()
    let elapsedMs = 0
    for (const [i, step] of steps.entries()) {
      if (steps[i - 1]?.turn !== step.turn) {
        elapsedMs = 0
      }
      elapsedMs += stepDuration(step)
      const reply = saved.messages[step.end]
      if (reply?.role === 'assistant' && !reply.tool_calls?.length) {
        timings[step.end] = timings[step.end] ?? {
          elapsedMs,
          tokensPerSecond: inferenceMetrics({ ...step, entries: [] }).speed
        }
      }
    }
    store.setState({
      title: saved.title,
      titleSource: saved.titleSource,
      steps,
      timings,
      snapshot: last !== -1 ? requestSnapshot(steps, saved.messages, last) : undefined,
      modelId: saved.modelId,
      thinking: saved.thinking,
      permissionMode: saved.permissionMode,
      messages: saved.messages,
      epoch: current.epoch + 1
    })
    if (saved.title && saved.title !== 'Finch') {
      syncOpenHarnessTabTitles(sessionId, saved.title)
    }
  } catch (error) {
    store.setState({ hydrationFailed: true })
    console.warn('[harness] failed to load session', error)
  } finally {
    store.setState({ hydrated: true, hydrating: false })
  }
}

export function summarizeFirstMessageTitle(args: {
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
