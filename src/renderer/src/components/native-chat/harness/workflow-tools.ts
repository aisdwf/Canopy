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
import type { WorkflowTool, HarnessWorkflow } from '../../../../../shared/harness'
import { toolSchemas } from '../../../../../shared/harness-tools'
import type { ToolContext } from './harness-tools'

type WorkflowCall = Pick<ToolContext, 'files' | 'signal' | 'approve'> & {
  worktree: Worktree
  repos: readonly Repo[]
  workflow?: HarnessWorkflow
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
      !current?.tools.includes(name) ||
      current.issue !== workflow?.issue ||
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
  if (name === 'get_issue' || name === 'update_issue') {
    const { directory, ...changes } = toolSchemas[name].parse(args)
    const issue = directory
      ? current.repositories.find((item) => item.directory === directory)?.issue
      : current.issue
    if (!issue) {
      throw new Error('请指定已挂载 Issue 并启用 Issue 工具的仓库目录')
    }
    if (
      name === 'update_issue' &&
      !(await approve(['更新 Issue', issue, JSON.stringify(changes)].join('\n')))
    ) {
      return declined
    }
    check()
    return JSON.stringify(await window.api.giteaBoard.issue({ issue, ...changes }))
  }
  const input = toolSchemas.prepare_pr.parse(args)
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
  const issue = branches.issue
  const head = normalizeHostedReviewHeadRef(row.branch)
  const base = normalizeHostedReviewBaseRef(branches[input.target])
  const remote = branches.remote
  if (
    !head ||
    !base ||
    [branches.test, branches.main].map(normalizeHostedReviewBaseRef).includes(head) ||
    (row.pushTarget &&
      (row.pushTarget.remoteCreated ||
        row.pushTarget.branchName !== head ||
        row.pushTarget.remoteName !== remote))
  ) {
    throw new Error('请使用本仓库的任务分支准备 PR')
  }
  const changeIssue = input.closeIssue || input.dependsOnIssue
  if (changeIssue && !issue) {
    throw new Error('请在目标仓库挂载 Issue 并启用 Issue 工具')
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
      live.path !== root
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
  const owner = { repoId: repo.id, repoOwnerExecutionHostId: host, worktreePath: root }
  const before = await inspect()
  if (
    before.entries.some((entry) => !paths.has(entry.path)) ||
    (before.entries.length &&
      paths.size !== new Set(before.entries.map((entry) => entry.path)).size)
  ) {
    throw new Error('请先核对工作区变更，提交路径必须与本次改动一致。')
  }
  if (before.upstream && before.upstream !== `${remote}/${head}`) {
    throw new Error(`上游与目标任务分支不一致：${before.upstream}`)
  }
  const preview = await appStoreActions.getHostedReviewCreationEligibility({
    ...owner,
    repoPath: repo.path,
    base,
    branch: head,
    currentHeadOid: before.head
  })
  if (preview.provider !== 'gitea' || preview.reviewLookupOutcome === 'unavailable') {
    throw new Error('无法确认 Gitea 仓库和已有 PR，请检查连接')
  }
  if (!preview.defaultBaseRef || normalizeHostedReviewBaseRef(preview.defaultBaseRef) !== base) {
    throw new Error(`无法确认目标分支 ${base}`)
  }
  const description = [
    `准备 PR · ${repo.displayName}`,
    root,
    preview.review?.url,
    `${head} → ${base}`,
    input.title,
    input.body,
    before.entries.length ? `提交 ${[...paths].join('、')}` : null,
    `推送 ${remote}/${head}`,
    input.dependsOnIssue ? `PR 依赖 ${issue}` : null,
    input.closeIssue ? `关闭 ${issue}` : null
  ]
    .filter(Boolean)
    .join('\n')
  if (!(await approve(description))) {
    return declined
  }
  const now = await inspect()
  if (JSON.stringify(now) !== JSON.stringify(before)) {
    throw new Error('确认期间工作区发生变化')
  }
  if (now.entries.length && member) {
    check()
    await commitTaskFolderMember(route, {
      memberRootPath: member.checkoutPath,
      expectedStatus: now.token,
      message: input.title,
      stageAllIfIndexEmpty: true,
      selectedPaths: [...paths]
    })
  } else if (now.entries.length) {
    check()
    await bulkStageRuntimeGitPaths(git, [...paths])
    const staged = await inspect()
    if (
      staged.head !== before.head ||
      staged.entries.some(
        (entry) => !('area' in entry) || entry.area !== 'staged' || !paths.has(entry.path)
      )
    ) {
      throw new Error('暂存区发生变化，请检查后重试')
    }
    check()
    const commit = await commitRuntimeGit(git, input.title)
    if (!commit.success) {
      throw new Error(commit.error ?? '提交失败')
    }
  }
  const ready = await inspect()
  if (ready.entries.length) {
    throw new Error('工作区仍有变更')
  }
  check()
  const pushTarget = { remoteName: remote, branchName: head, localBranchName: head }
  await (member
    ? pushTaskFolderMember(route, member.checkoutPath, ready.token, {
        setUpstream: !ready.upstream,
        pushTarget
      })
    : pushRuntimeGit(git, { publish: !ready.upstream, pushTarget }))
  const pushed = `已推送 ${remote}/${head}`
  let confirmedPr: string | undefined
  try {
    check()
    const result = await appStoreActions.createHostedReview(repo.path, {
      ...owner,
      base,
      head,
      provider: 'gitea',
      title: input.title,
      body: input.body,
      useTemplate: false
    })
    const url = result.ok
      ? result.url
      : result.code === 'already_exists' && result.existingReview?.url === preview.review?.url
        ? preview.review?.url
        : undefined
    if (!url) {
      throw new Error(result.ok ? '未返回 PR 地址' : result.error)
    }
    confirmedPr = url
    if (issue && changeIssue) {
      check()
      const updated = await window.api.giteaBoard.issue({
        issue,
        dependsOnIssueForPr: input.dependsOnIssue ? url : undefined,
        state: input.closeIssue ? 'closed' : undefined
      })
      return JSON.stringify({
        pushed,
        pr: url,
        issue,
        dependsOnIssue: input.dependsOnIssue,
        state: updated.state
      })
    }
    return JSON.stringify({ pushed, pr: url })
  } catch (error) {
    return JSON.stringify({ pushed, pr: confirmedPr, error: String(error) })
  }
}
