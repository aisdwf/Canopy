import { WorkspaceBucketReverseIndex } from '@/store/workspace-layout/frames/frame-records-shown-outside'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { HarnessModel } from '../../../../../shared/harness'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { useAppStore } from '@/store/index'
import { appStoreActions } from '@/store/actions'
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

const harnessSessions = new WorkspaceBucketReverseIndex<Tab>((tabs) =>
  tabs.filter((tab) => tab.agentSessionAgent === 'harness').map((tab) => tab.entityId)
)

export function openHarnessTabs(sessionId: string): Tab[] {
  const index = harnessSessions.sync(useAppStore.getState().unifiedTabsByWorktree)
  const matches: Tab[] = []
  for (const workspace of index.keysFor(sessionId)) {
    for (const tab of index.get(workspace) ?? []) {
      if (tab.agentSessionAgent === 'harness' && tab.entityId === sessionId) {
        matches.push(tab)
      }
    }
  }
  return matches
}

export function emitHarnessSessionsChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(HARNESS_SESSIONS_CHANGED_EVENT))
  }
}

export function syncOpenHarnessTabTitles(sessionId: string, title: string): void {
  const normalized = normalizeHarnessSessionTitle(title)
  if (!normalized) {
    return
  }
  for (const tab of openHarnessTabs(sessionId)) {
    if (tab.label !== normalized) {
      appStoreActions.setTabLabel(tab.id, normalized)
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
  const updated = await window.api.harness.renameSession(
    args.sessionId,
    normalized,
    source,
    source === 'model' ? args.store?.getState().historyRevision : undefined
  )
  if (!updated) {
    return null
  }
  args.store?.setState({ title: updated.title, titleSource: updated.titleSource })
  syncOpenHarnessTabTitles(args.sessionId, updated.title)
  emitHarnessSessionsChanged()
  return updated.title
}

export async function setAgentTitle(sessionId: string, store: SessionStore, title: string) {
  const next = await renameHarnessSessionTitle({ sessionId, store, title, source: 'agent' })
  return next ? `标题已更新为：${next}` : '标题不能为空'
}

type SessionOwner = {
  sessionId: string
  store: SessionStore
  worktree: Worktree
  executionHostId?: string
  modelName?: string
}

export function sessionPayload(args: SessionOwner, root: string): HarnessSessionSaveInput {
  const state = args.store.getState()
  return {
    sessionId: args.sessionId,
    historyRevision: state.historyRevision,
    workspace: root,
    worktreeId: args.worktree.id,
    executionHostId: args.executionHostId ?? workflowHost(args.worktree),
    branch:
      !args.worktree.unverified && root === args.worktree.path ? args.worktree.branch : undefined,
    modelId: state.modelId,
    modelName: args.modelName,
    thinking: state.thinking,
    permissionMode: state.permissionMode,
    steps: state.steps,
    messages: state.messages,
    timings: Array.from(state.timings, (item) => item ?? null)
  }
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
      historyRevision: saved.historyRevision,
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
    store.setState({ hydrationFailed: true, error: String(error) })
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
  const {
    historyRevision,
    messages: [first]
  } = args.store.getState()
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
      summarizeTitle: true,
      thinking: 'nothink',
      messages: [{ role: 'user', content: prompt }]
    })
    .then(async (reply) => {
      const current = args.store.getState()
      if (
        current.messages[0] !== first ||
        current.historyRevision !== historyRevision ||
        current.rewinding ||
        (current.titleSource && current.titleSource !== 'auto')
      ) {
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

export async function recoverHarnessTurn(sessionId: string, store: SessionStore, error: unknown) {
  const saved = await window.api.harness.loadSession(sessionId).catch(() => null)
  if (!saved) {
    store.setState({
      hydrationFailed: true,
      error: `Could not verify Finch history. Reopen the session before continuing. ${errorMessage(error)}`
    })
    return false
  }
  store.setState({
    historyRevision: saved.historyRevision,
    messages: saved.messages,
    steps: saved.steps ?? [],
    timings: saved.timings?.map((timing) => timing ?? undefined) ?? []
  })
  return true
}
