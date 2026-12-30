import { appStoreActions } from '@/store/actions'
import { runKeyedSerializedOperation } from '../../../../../shared/concurrency/keyed-serialized-operations'
import { EXPECT_NO_PARENT } from '../../../../../shared/worktree/lineage-parent-changed'
import { toolSchemas } from '../../../../../shared/harness-tools'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ToolContext } from './harness-tools'
import type { sendTurn } from './harness-session'
import { projectScope, requireProjectTarget } from './project-scope'
import { childSessions, projectMessage } from './project-message'

export type ProjectCall = Pick<ToolContext, 'approve' | 'enabled' | 'signal' | 'permissionMode'> & {
  args: unknown
  worktree: Worktree
  sessionId: string
  sendTurn: typeof sendTurn
}
const creations = new Map<string, Promise<void>>()

function currentScope(task: Worktree) {
  const scope = projectScope(task)
  if (!scope?.live) {
    throw new Error('项目或工作树已变更')
  }
  return scope
}

function member(task: Worktree, repoId: string) {
  const repo = currentScope(task).members.find((item) => item.id === repoId)
  if (!repo) {
    throw new Error('仓库不在当前项目组或主机')
  }
  return repo
}

function childInfo(row: Worktree) {
  return {
    target: row.instanceId,
    repoId: row.repoId,
    branch: row.branch,
    sessions: childSessions(row)
  }
}

async function createChild(call: ProjectCall, repoId: string, name: string) {
  const { worktree, signal } = call
  const { host, targets } = currentScope(worktree)
  const repo = member(worktree, repoId)
  if (repo.kind === 'folder' || !worktree.instanceId) {
    throw new Error('需要有效的父工作树和 Git 仓库')
  }
  const children = targets.filter(
    (entry) => entry.relation === 'child' && entry.row.repoId === repoId
  )
  if (children.length === 1) {
    return childInfo(children[0].row)
  }
  if (children.length > 1) {
    throw new Error('已有多个子工作树，请用 list 选择目标')
  }
  if (!(await call.approve(`创建并挂载子工作树\n${repo.path}\n${name}`))) {
    return '用户已拒绝'
  }
  signal.throwIfAborted()
  if (member(worktree, repoId).path !== repo.path) {
    throw new Error('仓库已变更')
  }
  const result = await appStoreActions.createWorktree(repoId, name, {
    executionHostId: host,
    parentWorktreeId: worktree.id
  })
  if (!result.worktree.instanceId || !result.lineage) {
    throw new Error('工作树已创建但未确认挂载，请用 list 核对')
  }
  return childInfo(requireProjectTarget(worktree, result.worktree.instanceId, true))
}

export async function executeProjectTool(call: ProjectCall): Promise<string> {
  const { action, repoId, name, target, sessionId, message } = toolSchemas.project.parse(call.args)
  const { worktree, signal, enabled } = call
  const { host } = currentScope(worktree)
  if (action === 'list') {
    if (repoId && member(worktree, repoId).kind !== 'folder') {
      await appStoreActions.fetchWorktrees(repoId, {
        executionHostId: host,
        requireAuthoritative: true
      })
    }
    signal.throwIfAborted()
    return JSON.stringify(
      currentScope(worktree)
        .targets.filter((entry) => !repoId || entry.row.repoId === repoId)
        .map(({ row, relation, target }) => ({
          repoId: row.repoId,
          target,
          relation,
          branch: row.branch,
          path: row.path,
          sessions: relation === 'child' ? childSessions(row) : undefined
        }))
    )
  }
  if (action !== 'result' && !enabled.includes('write')) {
    throw new Error('未启用写入权限')
  }
  if (action === 'create') {
    if (!name || !repoId) {
      throw new Error('需要 repoId 和 name')
    }
    const key = JSON.stringify([host, worktree.instanceId, repoId])
    return JSON.stringify(
      await runKeyedSerializedOperation(creations, key, () => createChild(call, repoId, name))
    )
  }
  if (!target) {
    throw new Error('需要 target')
  }
  if (action === 'attach') {
    const candidate = () =>
      currentScope(worktree).targets.find(
        (item) => item.target === target && item.relation === 'available'
      )?.row
    const row = candidate()
    if (!row) {
      throw new Error('需要尚未挂载的独立工作树')
    }
    if (!(await call.approve(`挂载子工作树\n${row.path}\n${row.branch}`))) {
      return '用户已拒绝'
    }
    signal.throwIfAborted()
    const current = candidate()
    if (current?.id !== row.id || current.branch !== row.branch) {
      throw new Error('工作树已变更')
    }
    await appStoreActions.assignWorktreeParent(row.id, {
      executionHostId: host,
      parentWorktreeId: worktree.id,
      ifParentWorkspace: EXPECT_NO_PARENT
    })
    return JSON.stringify(childInfo(requireProjectTarget(worktree, target, true)))
  }
  return projectMessage(call, { action, target, sessionId, message })
}
