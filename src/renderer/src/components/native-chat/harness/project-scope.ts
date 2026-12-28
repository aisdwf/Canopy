import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison as pathKey
} from '../../../../../shared/file-access/cross-platform-path'
import type { HarnessProject } from '../../../../../shared/harness'
import { projectGroupMembers } from '../../../../../shared/project/groups/project-group-members'
import type { ProjectGroup } from '../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { getWorktreeHostIdentity } from '../../../../../shared/worktree/host-qualified-identity'
import {
  resolveWorkspaceLineageParents,
  getProjectedWorktreeLineage
} from '../../../../../shared/worktree/lineage/workspace-lineage-graph'
import type { WorktreeLineage } from '../../../../../shared/worktree/lineage-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import { worktreeWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { lineageStoreKeyOfRow } from '../../../../../shared/worktree/lineage/cross-store-lineage-resolution'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'

type ProjectTarget = {
  row: Worktree
  target: string
  relation: 'baseline' | 'child' | 'parent' | 'available'
}

function usable(row: Worktree) {
  return (
    !row.isBare &&
    !row.isArchived &&
    !row.prunable &&
    !row.unverified &&
    !row.removing &&
    !row.removalError
  )
}

export function resolveProjectScope(
  task: Worktree,
  repos: readonly Repo[],
  groups: readonly ProjectGroup[],
  rows: readonly Worktree[],
  lineage: Readonly<Record<string, WorktreeLineage>>
) {
  const host = workflowHost(task)
  const owner = repos.find(
    (repo) => repo.id === task.repoId && getRepoExecutionHostId(repo) === host
  )
  if (!owner?.projectGroupId) {
    return
  }
  const byId = new Map(
    groups
      .filter(
        (group) => group.createdFrom !== 'thread-home' && getRepoExecutionHostId(group) === host
      )
      .map((group) => [group.id, group])
  )
  const chain: ProjectGroup[] = []
  let group = byId.get(owner.projectGroupId)
  while (group) {
    if (chain.includes(group)) {
      return
    }
    chain.unshift(group)
    group = group.parentGroupId ? byId.get(group.parentGroupId) : undefined
  }
  if (!chain.length) {
    return
  }
  const members = projectGroupMembers(chain[0], groups, repos)
  const memberById = new Map(members.map((repo) => [repo.id, repo]))
  const local = rows.filter((row) => workflowHost(row) === host && memberById.has(row.repoId))
  const live = local.find(
    (row) =>
      row.id === task.id &&
      row.repoId === task.repoId &&
      row.instanceId === task.instanceId &&
      row.path === task.path &&
      row.branch === task.branch &&
      usable(row)
  )
  const parents = resolveWorkspaceLineageParents(
    lineage,
    new Map(local.map((row) => [getWorktreeHostIdentity(row), row]))
  )
  const targets: ProjectTarget[] = []
  for (const row of local) {
    if (!live || row.id === live.id || !usable(row)) {
      continue
    }
    const repo = memberById.get(row.repoId)!
    const primary = pathKey(row.path) === pathKey(repo.path)
    if (primary || row.isMainWorktree) {
      if (repo.id !== task.repoId) {
        targets.push({ row, target: `base:${repo.id}`, relation: 'baseline' })
      }
      continue
    }
    if (
      !row.instanceId ||
      !live.instanceId ||
      !row.branch ||
      row.taskFolderRoot ||
      repo.kind === 'folder'
    ) {
      continue
    }
    const parent = parents.get(getWorktreeHostIdentity(row))
    if (parent === live) {
      targets.push({ row, target: row.instanceId, relation: 'child' })
    } else if (parents.get(getWorktreeHostIdentity(live)) === row) {
      targets.push({ row, target: row.instanceId, relation: 'parent' })
    } else if (!getProjectedWorktreeLineage(row, lineage)) {
      targets.push({ row, target: row.instanceId, relation: 'available' })
    }
  }
  return { host, chain, members, live, targets, local }
}

export function projectScope(task: Worktree) {
  const state = useAppStore.getState()
  if (!state.repos.some((repo) => repo.id === task.repoId && repo.projectGroupId)) {
    return
  }
  const scope = resolveProjectScope(
    task,
    state.repos,
    state.projectGroups,
    appStoreActions.allWorktrees(),
    state.worktreeLineageById
  )
  if (!scope) {
    return
  }
  scope.targets = scope.targets.filter(({ relation, row }) => {
    if (relation !== 'available') {
      return true
    }
    const key = worktreeWorkspaceKey(row.id)
    return (
      !state.workspaceLineageByChildKey[key] &&
      !state.crossStoreLineageByStoreKey[lineageStoreKeyOfRow(row) ?? '']?.[key]
    )
  })
  return scope
}

export function projectContext(task: Worktree, sessionId: string): HarnessProject | undefined {
  const scope = projectScope(task)
  if (!scope) {
    return
  }
  return {
    groups: scope.chain.map(({ name, description, instructions }) => ({
      name,
      description,
      instructions
    })),
    sessionId,
    repoId: task.repoId,
    repositories: scope.members.map(({ id, displayName, path, kind }) => ({
      repoId: id,
      name: displayName,
      path,
      kind: kind ?? 'git'
    })),
    worktrees: scope.targets.flatMap(({ target, row, relation }) =>
      relation === 'available' ? [] : [{ target, repoId: row.repoId, branch: row.branch, relation }]
    )
  }
}

export function requireProjectTarget(task: Worktree, target: string, write: boolean) {
  return resolveTarget(projectScope(task), target, write)
}

function resolveTarget(scope: ReturnType<typeof projectScope>, target: string, write: boolean) {
  const matches = scope?.targets.filter((item) => item.target === target)
  const match = matches?.length === 1 ? matches[0] : undefined
  if (!match || match.relation === 'available' || (write && match.relation !== 'child')) {
    throw new Error('目标不可用。跨仓库修改需要挂载子工作树，请用 project list 核对。')
  }
  return match.row
}

export function protectedProjectPaths(task: Worktree) {
  const scope = projectScope(task)
  if (!scope) {
    return []
  }
  const paths = scope.members.filter((repo) => repo.id !== task.repoId).map((repo) => repo.path)
  for (const row of scope.local) {
    if (row.repoId !== task.repoId && usable(row)) {
      paths.push(row.path)
    }
  }
  return [...new Set(paths)]
}

export function checkProjectWrite(
  task: Worktree,
  path: string,
  target?: string,
  expected?: Worktree
) {
  const scope = projectScope(task)
  const row = target ? resolveTarget(scope, target, true) : task
  if (
    expected &&
    (row.id !== expected.id || row.path !== expected.path || row.branch !== expected.branch)
  ) {
    throw new Error('子工作树已变更')
  }
  if (!scope) {
    return
  }
  const otherRoots = scope.members.filter((repo) => repo.id !== row.repoId).map((repo) => repo.path)
  for (const other of scope.local) {
    if (other.repoId !== row.repoId) {
      otherRoots.push(other.path)
    }
  }
  for (const root of otherRoots) {
    if (
      isPathInsideOrEqual(root, path) &&
      (!isPathInsideOrEqual(root, row.path) || pathKey(root) === pathKey(row.path))
    ) {
      throw new Error('禁止直接写入兄弟仓库，请使用已挂载的子工作树。')
    }
  }
}
