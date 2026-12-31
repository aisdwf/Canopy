import { giteaWorkflow } from './gitea-workflow'
import { appStoreActions } from '@/store/actions'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { currentWorkflowContext, workflowRepositories } from './workflow-repositories'
import {
  commitTaskFolderMember,
  getTaskFolderStatus,
  pushTaskFolderMember
} from '@/runtime/source-control/git/runtime-task-folder-client'
import { getRuntimeGitStatus } from '@/runtime/source-control/git/runtime-git-status-client'
import { bulkStageRuntimeGitPaths } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import {
  commitRuntimeGit,
  pushRuntimeGit
} from '@/runtime/source-control/git/runtime-git-sync-client'
import {
  normalizeHostedReviewHeadRef,
  normalizeHostedReviewBaseRef
} from '../../../../../shared/source-control/hosted-review/hosted-review-refs'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { WorkflowTool, HarnessWorkflow, HarnessConfig } from '../../../../../shared/harness'
import { toolSchemas } from '../../../../../shared/harness-tools'
import type { ToolContext } from './harness-tools'

export type WorkflowCall = Pick<ToolContext, 'files' | 'signal' | 'approve'> & {
  worktree: Worktree
  repos: readonly Repo[]
  workflow?: HarnessWorkflow
  config: HarnessConfig
  enabled: ToolContext['enabled']
  vision: boolean
  onImage: (image: string) => void
  name: WorkflowTool
  args: unknown
}

export async function executeWorkflowTool(call: WorkflowCall): Promise<string> {
  const { worktree, repos, signal, name, args, workflow, approve } = call
  const host = workflowHost(worktree)
  function check() {
    signal.throwIfAborted()
    const current = currentWorkflowContext(worktree)
    if (
      !call.enabled.includes(name) ||
      !current?.tools.includes(name) ||
      JSON.stringify(current.issues) !== JSON.stringify(workflow?.issues) ||
      JSON.stringify(current.tools) !== JSON.stringify(workflow?.tools) ||
      JSON.stringify(current.repositories) !== JSON.stringify(workflow?.repositories)
    ) {
      throw new Error('工作流配置已变更，请重新读取任务')
    }
    return current
  }
  const current = check()
  const declined = '用户已拒绝，请停止操作。'
  if (name === 'set_task_stage') {
    const { stage } = toolSchemas.set_task_stage.parse(args)
    if (!(await approve(`更新任务阶段 · ${current.stage} → ${stage}`))) {
      return declined
    }
    if (check().stage !== current.stage) {
      throw new Error('确认期间任务阶段已变更')
    }
    const result = await appStoreActions.updateWorktreeMeta(
      worktree.id,
      { workspaceStatus: stage },
      { executionHostId: host }
    )
    if (!result.ok) {
      throw new Error(result.error)
    }
    if (workflow) {
      workflow.stage = stage
    }
    return stage
  }
  const gitea = await giteaWorkflow(call, current, check)
  if (name !== 'commit_and_push') {
    return gitea.execute(name, args)
  }
  const input = toolSchemas.commit_and_push.parse(args)
  const targets = workflowRepositories(worktree, repos).filter(
    (entry) =>
      entry.context.pr &&
      (input.directory
        ? entry.context.directory === input.directory
        : !entry.member || entry.row.id === worktree.id)
  )
  if (targets.length !== 1) {
    throw new Error('请选择一个已启用 PR 工具的仓库目录')
  }
  const { row, repo, member, context: branches } = targets[0]
  const root = row.path
  const nameOnBoard = gitea.repoName(repo)
  const head = normalizeHostedReviewHeadRef(row.branch)
  const remote = branches.remote
  if (
    !head ||
    !nameOnBoard ||
    [branches.test, branches.main].map(normalizeHostedReviewBaseRef).includes(head) ||
    (row.pushTarget &&
      (row.pushTarget.remoteCreated ||
        row.pushTarget.branchName !== head ||
        row.pushTarget.remoteName !== remote))
  ) {
    throw new Error('请使用看板所连接 Gitea 仓库的任务分支推送')
  }
  const git = { ...call.files, worktreeId: row.id, worktreePath: root }
  const paths = new Set(input.files)
  const route = { target: call.files.target, worktreeId: worktree.id, hostId: host }
  async function inspect() {
    check()
    const live = appStoreActions.getKnownWorktreeById(row.id, host)
    if (
      !live ||
      live.instanceId !== row.instanceId ||
      live.branch !== row.branch ||
      live.path !== root ||
      JSON.stringify(live.pushTarget) !== JSON.stringify(row.pushTarget)
    ) {
      throw new Error('子项目或分支已切换')
    }
    if (member) {
      const snapshot = await getTaskFolderStatus(route, {
        workspaceRoot: worktree.taskFolderRoot ?? worktree.path,
        members: [member],
        memberRootPath: member.checkoutPath
      })
      const status = snapshot.repositories.find((item) => item.rootPath === member.checkoutPath)
      if (
        !status?.statusToken ||
        status.error ||
        status.branch !== head ||
        status.changes.some((change) => change.unmerged)
      ) {
        throw new Error(status?.error ?? '子项目状态已变更')
      }
      return {
        token: status.statusToken,
        head: status.headOid,
        entries: status.changes,
        upstream: status.upstream
      }
    }
    const result = await getRuntimeGitStatus(git, { signal, includeLineStats: false })
    if (
      result.readError ||
      !result.branch ||
      normalizeHostedReviewHeadRef(result.branch) !== head ||
      result.didHitLimit ||
      result.entries.some((entry) => entry.conflictKind || entry.submoduleRoot) ||
      result.conflictOperation !== 'unknown'
    ) {
      throw new Error(result.readError || '无法确认任务分支或存在未解决的 Git 操作')
    }
    return {
      head: result.head,
      entries: result.entries,
      upstream: result.upstreamStatus?.upstreamName
    }
  }

  const before = await inspect()
  if (
    before.entries.some((entry) => !paths.has(entry.path)) ||
    paths.size !== new Set(before.entries.map((entry) => entry.path)).size
  ) {
    throw new Error('请先核对工作区变更，提交路径必须与本次改动一致。')
  }
  if (before.upstream && before.upstream !== `${remote}/${head}`) {
    throw new Error(`上游与目标任务分支不一致：${before.upstream}`)
  }
  const { message } = input
  if (paths.size && !message) {
    throw new Error('请指定本次提交信息')
  }
  const rows: [string, string][] = [
    ['工作目录', root],
    ['推送', `${remote}/${head}`]
  ]
  if (paths.size && message) {
    rows.push(['提交信息', message], ['提交文件', [...paths].join('、')])
  }
  if (
    !(await gitea.confirm(paths.size ? '请求提交并推送' : '请求推送任务分支', nameOnBoard, rows))
  ) {
    return declined
  }
  const now = await inspect()
  if (JSON.stringify(now) !== JSON.stringify(before)) {
    throw new Error('确认期间工作区发生变化')
  }
  if (paths.size && message && member) {
    check()
    await commitTaskFolderMember(route, {
      memberRootPath: member.checkoutPath,
      expectedStatus: now.token,
      message,
      stageAllIfIndexEmpty: true,
      selectedPaths: [...paths]
    })
  } else if (paths.size && message) {
    check()
    await bulkStageRuntimeGitPaths(git, [...paths])
    const staged = await inspect()
    if (
      staged.head !== before.head ||
      staged.upstream !== before.upstream ||
      staged.entries.length !== paths.size ||
      staged.entries.some(
        (entry) => !('area' in entry) || entry.area !== 'staged' || !paths.has(entry.path)
      )
    ) {
      throw new Error('暂存区发生变化，请检查后重试')
    }
    check()
    const commit = await commitRuntimeGit(git, message)
    if (!commit.success) {
      throw new Error(commit.error ?? '提交失败')
    }
  }
  try {
    const ready = await inspect()
    if (
      ready.entries.length ||
      ready.upstream !== before.upstream ||
      (!paths.size && ready.head !== before.head)
    ) {
      throw new Error('推送前工作区或分支已变更')
    }
    await gitea.recheck()
    const pushTarget = { remoteName: remote, branchName: head, localBranchName: head }
    await (member
      ? pushTaskFolderMember(route, member.checkoutPath, ready.token, {
          setUpstream: !ready.upstream,
          pushTarget
        })
      : pushRuntimeGit(git, { publish: !ready.upstream, pushTarget }))
  } catch (error) {
    throw new Error(
      `${paths.size ? '本地已提交，' : ''}未确认推送成功，请核对后仅重试推送：${String(error)}`
    )
  }
  return JSON.stringify({
    repo: nameOnBoard,
    head,
    committed: paths.size > 0,
    pushed: `已推送 ${remote}/${head}`
  })
}
