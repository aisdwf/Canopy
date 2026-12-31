import { useAppStore } from '@/store'
import { appStoreActions } from '@/store/actions'
import { findIndexedRepoOwnerForHost } from '@/lib/workspace/ownership/repo-owner-index'
import { workflowDraft, workflowHost } from '@/lib/workspace/task-workflow'
import { taskFolderSourceControlTarget } from '@/runtime/source-control/git/runtime-task-folder-client'
import { normalizeRuntimePathForComparison as pathKey } from '../../../../../shared/file-access/cross-platform-path'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { composeWorktreeId } from '../../../../../shared/worktree/id'
import { getWorkspaceAttachments } from '../../../../../shared/workspace-attachments/workspace-attachments'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { TaskFolderMemberCheckout } from '../../../../../shared/project/task-folder/task-folder-types'
import type { HarnessWorkflow, WorkflowTool } from '../../../../../shared/harness'

export function workflowRepositories(task: Worktree, repos: readonly Repo[]) {
  const host = workflowHost(task)
  function target(row: Worktree, repo: Repo, member?: TaskFolderMemberCheckout) {
    if (
      row.unverified ||
      !row.branch ||
      row.repoId !== repo.id ||
      workflowHost(row) !== host ||
      repo.kind === 'folder'
    ) {
      return []
    }
    const { enabled, policy, issues } = workflowDraft(row, getWorkspaceAttachments(row))
    if (!enabled.includes('pr') && !enabled.includes('prompt') && !enabled.includes('issue')) {
      return []
    }
    const context = {
      directory: member?.relativePath ?? '.',
      branch: row.branch,
      repoId: repo.id,
      repo: enabled.includes('pr')
        ? repo.gitRemoteIdentity?.canonicalKey.match(
            /\/([\p{L}\p{N}_.-]+\/[\p{L}\p{N}_.-]+)$/u
          )?.[1]
        : undefined,
      instanceId: row.instanceId,
      remote: repo.gitRemoteIdentity?.remoteName ?? 'origin',
      pr: enabled.includes('pr'),
      test: policy.test,
      main: policy.main,
      issues: issues.flatMap((item) => (item.url ? [item.url] : [])),
      instructions: member && enabled.includes('prompt') ? policy.instructions : undefined
    }
    return [{ repo, row, member, context }]
  }
  const members = task.taskFolderMembers
  if (!members?.length || !task.taskFolderRoot) {
    const repo = findIndexedRepoOwnerForHost(repos, task.repoId, host)
    return repo ? target(task, repo) : []
  }
  if (!taskFolderSourceControlTarget(host)) {
    return []
  }
  return members.flatMap((member) => {
    if (member.kind !== 'git') {
      return []
    }
    const matches = repos.filter(
      (repo) =>
        getRepoExecutionHostId(repo) === host &&
        pathKey(repo.path) === pathKey(member.sourcePath) &&
        (!member.repoId || repo.id === member.repoId)
    )
    if (matches.length !== 1) {
      return []
    }
    const repo = matches[0]
    const row =
      pathKey(member.checkoutPath) === pathKey(task.path)
        ? task
        : appStoreActions.getKnownWorktreeById(
            composeWorktreeId(repo.id, member.checkoutPath),
            host
          )
    return row && pathKey(row.path) === pathKey(member.checkoutPath)
      ? target(row, repo, member)
      : []
  })
}

const instructions =
  '根据实际进展更新调研、修改阶段。修改完成后切换到手动验证，说明功能变化并等待用户启动预览验证。提测、完结由用户切换。按各仓库的规范操作。已载入的项目说明无需重复读取。仅按用户要求操作明确指定的 Issue。以工具返回的各步结果为准。由用户合并 PR。'

export function workflowContext(
  worktree: Worktree,
  repos: readonly Repo[]
): HarnessWorkflow | undefined {
  if (!findIndexedRepoOwnerForHost(repos, worktree.repoId, workflowHost(worktree))) {
    return undefined
  }
  const { enabled, policy, issues } = workflowDraft(worktree, getWorkspaceAttachments(worktree))
  const repositories = workflowRepositories(worktree, repos).map((item) => item.context)

  const tools: WorkflowTool[] = ['search_issues', 'get_issue']
  if (
    enabled.includes('stage') &&
    !['in-review', 'completed'].includes(worktree.workspaceStatus ?? '')
  ) {
    tools.push('set_task_stage')
  }
  if (enabled.includes('issue')) {
    tools.push('discuss_issue', 'update_issue', 'create_issue')
  }
  if (enabled.includes('pr')) {
    tools.push('create_pr')
  }
  if (repositories.some((repo) => repo.pr)) {
    tools.push('commit_and_push')
  }
  return {
    tools,
    stage: worktree.workspaceStatus ?? 'todo',
    issues: issues.flatMap((item) => (item.url ? [item.url] : [])),
    repositories,
    instructions: enabled.includes('prompt')
      ? [instructions, policy.instructions].filter(Boolean).join('\n')
      : undefined
  }
}

export function currentWorkflowContext(worktree: Worktree) {
  const host = workflowHost(worktree)
  const live = appStoreActions.getKnownWorktreeById(worktree.id, host)
  if (
    !live ||
    live.instanceId !== worktree.instanceId ||
    live.branch !== worktree.branch ||
    live.path !== worktree.path ||
    live.repoId !== worktree.repoId ||
    live.taskFolderRoot !== worktree.taskFolderRoot ||
    JSON.stringify(live.taskFolderMembers) !== JSON.stringify(worktree.taskFolderMembers)
  ) {
    throw new Error('任务或分支已切换')
  }
  return workflowContext(live, useAppStore.getState().repos)
}
