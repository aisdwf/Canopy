import { useAppStore } from '@/store'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { openStructuredAgentSessionProvisionalTab } from '@/lib/agent-session/launch/structured-agent-session-launch-surface'
import { afterPendingTab } from '@/runtime/workspace-layout/intents/layout-owner-pending-tabs'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import type { Worktree } from '../../../../../shared/worktree/types'
import {
  onNativeChatViewTabRelease,
  readNativeChatViewMemory,
  writeNativeChatViewMemory
} from '../pane/ownership/native-chat-view-memory'
import { createHarnessSession, type SessionStore } from './harness-store'
import { hydrateHarnessSession } from './harness-session-persistence'
import { requireProjectTarget } from './project-scope'
import type { ProjectCall } from './project-tools'

function tabsFor(row: Worktree) {
  return (useAppStore.getState().unifiedTabsByWorktree[row.id] ?? []).filter(
    (tab) =>
      tab.agentSessionAgent === 'harness' && (tab.executionHostId ?? 'local') === workflowHost(row)
  )
}

export function childSessions(row: Worktree) {
  return tabsFor(row).map((tab) => ({ sessionId: tab.entityId, title: tab.label }))
}

function waitForResult(store: SessionStore, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      stop()
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, 30000)
    const stop = store.subscribe((state) => {
      if (!state.running || state.approval) {
        finish()
      }
    })
    signal.addEventListener('abort', finish, { once: true })
    const state = store.getState()
    if (!state.running || state.approval || signal.aborted) {
      finish()
    }
  })
}

export async function projectMessage(
  call: ProjectCall,
  input: {
    action: 'dispatch' | 'send' | 'result'
    target: string
    sessionId?: string
    message?: string
  }
) {
  const { action, target, message } = input
  const { worktree, signal } = call
  const row = requireProjectTarget(worktree, target, true)
  const host = workflowHost(row)
  const sessionId = action === 'dispatch' ? createNonSecureContextUuid() : input.sessionId
  if (!sessionId || sessionId === call.sessionId) {
    throw new Error('需要子会话 ID')
  }
  const verify = () => {
    signal.throwIfAborted()
    const live = requireProjectTarget(worktree, target, true)
    if (live.id !== row.id || live.path !== row.path || live.branch !== row.branch) {
      throw new Error('工作树已变更')
    }
  }
  if (action !== 'result') {
    if (!message) {
      throw new Error('缺少消息')
    }
    if (
      !(await call.approve(
        [
          action === 'dispatch' ? '派发 Finch 任务' : '发送至 Finch 会话',
          '本次授权仅限发送消息。子任务权限不超过父会话和子会话各自的有效权限，SVN 写入须单独审批。',
          row.path,
          sessionId,
          message
        ].join('\n')
      ))
    ) {
      return '用户已拒绝'
    }
    verify()
  }
  if (action === 'dispatch') {
    const opened = openStructuredAgentSessionProvisionalTab({
      worktreeId: row.id,
      agent: 'harness',
      executionHostId: host,
      sessionId,
      activate: false
    })
    await new Promise<void>((resolve, reject) =>
      afterPendingTab(opened.id, (id) =>
        id ? resolve() : reject(new Error('无法创建 Finch 会话'))
      )
    )
  }
  const exactTab = () => {
    verify()
    const matches = tabsFor(row).filter((tab) => tab.entityId === sessionId)
    if (matches.length !== 1) {
      throw new Error('子会话已关闭或不唯一，请用 list 核对')
    }
    return matches[0].id
  }
  const tab = { tabId: exactTab(), worktreeId: row.id }
  const key = `harness:${sessionId}`
  let store = readNativeChatViewMemory<SessionStore>(tab, key)
  if (!store) {
    store = createHarnessSession()
    writeNativeChatViewMemory(tab, key, store)
  }
  await hydrateHarnessSession(sessionId, store)
  if (store.getState().hydrating || store.getState().hydrationFailed) {
    throw new Error('子会话历史尚未就绪，请重新打开会话后再试')
  }
  const checkSession = () => {
    if (exactTab() !== tab.tabId || readNativeChatViewMemory(tab, key) !== store) {
      throw new Error('子会话已变更')
    }
  }
  if (action === 'result') {
    await waitForResult(store, signal)
    checkSession()
    const state = store.getState()
    const last = state.messages.at(-1)
    return JSON.stringify({
      sessionId,
      status: state.approval
        ? 'approval'
        : state.running
          ? 'running'
          : state.error
            ? 'error'
            : 'idle',
      error: state.error || undefined,
      reply: !state.running && last?.role === 'assistant' ? last.content : undefined
    })
  }
  const config = await window.api.harness.load()
  checkSession()
  const state = store.getState()
  if (state.running || state.hydrating || state.rewinding) {
    throw new Error('子会话正忙，请等候结果')
  }
  const model = state.modelId
    ? config.models.find((item) => item.id === state.modelId)
    : config.models[0]
  if (!model) {
    throw new Error('请选择 Finch 模型')
  }
  const prompt = `[父会话 ${call.sessionId} 委派，完成后直接回复结果]\n${message}`
  const admission = Promise.withResolvers<boolean>()
  const turn = call.sendTurn(
    sessionId,
    store,
    row,
    model,
    prompt,
    config,
    useAppStore.getState().repos,
    host,
    { parentPermission: call.permissionMode, accepted: () => admission.resolve(true) }
  )
  const controller = store.getState().running
  const abort = () => controller?.abort()
  const release = onNativeChatViewTabRelease(tab, abort)
  signal.addEventListener('abort', abort, { once: true })
  void turn.then(() => admission.resolve(false), admission.reject).finally(release)
  try {
    if (!(await admission.promise)) {
      throw new Error(store.getState().error || '子会话未接收消息')
    }
  } finally {
    signal.removeEventListener('abort', abort)
  }
  return JSON.stringify({ sessionId, target, status: 'sent' })
}
