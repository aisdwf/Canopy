import { useAppStore } from '@/store'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { normalizeGitRemoteUrl } from '../../../../../shared/git/remotes/git-remote-identity'
import { parseGiteaReference } from '../../../../../shared/source-control/gitea-workflow'
import { toolSchemas } from '../../../../../shared/harness-tools'
import type { HarnessWorkflow, WorkflowTool } from '../../../../../shared/harness'
import type { Repo } from '../../../../../shared/repository/repo-types'
import { projectScope } from './project-scope'
import type { WorkflowCall } from './workflow-tools'

type Rows = [string, string][]
const declined = '用户已拒绝，请停止操作。'

export async function giteaWorkflow(
  call: WorkflowCall,
  current: HarnessWorkflow,
  check: () => HarnessWorkflow
) {
  const { worktree, config, signal, enabled } = call
  const api = window.api.giteaBoard
  const { apiBaseUrl, login, version } = await api.account()
  const server = new URL(apiBaseUrl.replace(/\/api\/v1\/?$/i, ''))
  const prefix = `${server.host}${server.pathname.replace(/\/$/, '')}/`
  const ref = (issue: string) => parseGiteaReference(issue, apiBaseUrl)
  function repoName(repo: Repo) {
    const remote = repo.gitRemoteIdentity?.remoteUrl
    if (!remote) {
      return ''
    }
    const http = /^https?:/i.test(remote)
    if (http && new URL(remote).origin !== server.origin) {
      return ''
    }
    const key = normalizeGitRemoteUrl(remote, { keepPort: http })
    const expected = http ? prefix : `${server.hostname}/`
    if (!key?.startsWith(expected)) {
      return ''
    }
    const name = key.slice(expected.length)
    try {
      return ref(`${name}#1`).repo
    } catch {
      return ''
    }
  }
  function scope() {
    const host = workflowHost(worktree)
    const owner = useAppStore
      .getState()
      .repos.find((item) => item.id === worktree.repoId && getRepoExecutionHostId(item) === host)
    const members = projectScope(worktree)?.members ?? []
    const directories = useAppStore
      .getState()
      .repos.filter(
        (item) =>
          current.repositories.some((repo) => repo.repoId === item.id) &&
          getRepoExecutionHostId(item) === host
      )
    return [
      ...new Set(
        [
          ...(owner ? [owner] : []),
          ...directories,
          ...members.filter((repo) => getRepoExecutionHostId(repo) === host)
        ]
          .map(repoName)
          .filter(Boolean)
      )
    ]
  }
  const project = scope()
  const external = (repo: string) =>
    !project.some((name) => name.toLowerCase() === repo.toLowerCase())
  async function recheck() {
    const [latest, account] = await Promise.all([window.api.harness.load(), api.account()])
    check()
    if (
      version !== account.version ||
      login !== account.login ||
      apiBaseUrl !== account.apiBaseUrl
    ) {
      throw new Error('Gitea 账号已切换，请重新确认')
    }
    if (
      latest.revision !== config.revision ||
      JSON.stringify(project) !== JSON.stringify(scope())
    ) {
      throw new Error('项目或权限已变更，请重新确认')
    }
  }
  async function confirm(title: string, repo: string, rows: Rows, linked?: string) {
    const outside = external(repo) || Boolean(linked && external(linked))
    if (outside && !config.crossProjectWrites) {
      throw new Error('跨项目写入已关闭。可在设置 → Finch 工具中开启。')
    }
    signal.throwIfAborted()
    const accepted = await call.approve(`${login} · ${server.host}`, {
      title,
      rows: [['仓库', repo], ['范围', outside ? '跨项目写入' : '当前项目'], ...rows]
    })
    if (accepted) {
      await recheck()
    }
    return accepted
  }
  async function createPr(args: unknown) {
    const { repo, head, base, title, body, issue, dependsOnIssue, closeIssue } =
      toolSchemas.create_pr.parse(args)
    if (head === base || head.includes(':') || base.includes(':')) {
      throw new Error('请指定同仓库的不同分支')
    }
    ref(`${repo}#1`)
    const linked = issue ? ref(issue) : undefined
    const depends = dependsOnIssue ?? Boolean(issue)
    if (Boolean(linked) !== Boolean(depends || closeIssue)) {
      throw new Error('请明确指定 Issue 及关联或关闭动作')
    }
    if (linked && !enabled.includes('update_issue')) {
      throw new Error('Issue 更新已关闭')
    }
    const rows: Rows = [
      ['分支', `${head} → ${base}`],
      ['新建标题', title],
      ['新建正文', body]
    ]
    if (linked && depends) {
      rows.push(['PR 依赖', linked.url])
    }
    if (linked && closeIssue) {
      rows.push(['立即关闭 Issue', linked.url])
    }
    if (!(await confirm('请求创建或复用开放 PR', repo, rows, linked?.repo))) {
      return declined
    }
    const { url, prStatus } = await api.finch(version, {
      action: 'create_pr',
      args: { repo, head, base, title, body }
    })
    if (!url) {
      throw new Error('未返回 PR 链接')
    }
    const result = { pr: url, prStatus, repo, head, base }
    if (!linked) {
      return JSON.stringify(result)
    }
    const outcome = { ...result, issue: linked.url, depends: false, closeIssue: false }
    try {
      if (depends) {
        await recheck()
        await api.finch(version, {
          action: 'link_issue',
          args: { issue: linked.url, dependsOnIssueForPr: url }
        })
        outcome.depends = true
      }
      if (closeIssue) {
        await recheck()
        await api.finch(version, {
          action: 'update_issue',
          args: { issue: linked.url, state: 'closed' }
        })
        outcome.closeIssue = true
      }
    } catch (error) {
      return JSON.stringify({ ...outcome, issueError: String(error) })
    }
    return JSON.stringify(outcome)
  }
  async function execute(
    name: Exclude<WorkflowTool, 'commit_and_push' | 'set_task_stage'>,
    args: unknown
  ) {
    check()
    switch (name) {
      case 'search_issues':
        return JSON.stringify((await api.finch(version, { action: name, args, project })).data)
      case 'get_issue': {
        const input = toolSchemas.get_issue.parse(args)
        const bindings = input.directory
          ? current.repositories.find((item) => item.directory === input.directory)?.issues
          : current.issues
        const issue = input.issue ?? (bindings?.length === 1 ? bindings[0] : undefined)
        if (!issue) {
          throw new Error('请明确指定 owner/repo#编号 或 Issue 链接')
        }
        const result = await api.finch(version, {
          action: name,
          args: { ...input, issue },
          vision: call.vision
        })
        if (result.image) {
          call.onImage(result.image)
        }
        return JSON.stringify(result.data)
      }
      case 'create_pr':
        return createPr(args)
      case 'create_issue': {
        const input = toolSchemas.create_issue.parse(args)
        const repo = ref(`${input.repo}#1`).repo
        if (
          !(await confirm('请求创建 Issue', repo, [
            ['标题', input.title],
            ['正文', input.body]
          ]))
        ) {
          return declined
        }
        return JSON.stringify((await api.finch(version, { action: name, args: input })).data)
      }
      case 'discuss_issue':
      case 'update_issue': {
        const input = toolSchemas.update_issue.parse(
          name === 'discuss_issue' ? toolSchemas.discuss_issue.parse(args) : args
        )
        if (
          (input.comment || input.addLabels?.length || input.removeLabel) &&
          !enabled.includes('discuss_issue')
        ) {
          throw new Error('评论和标签操作已关闭')
        }
        const { repo, url, number } = ref(input.issue)
        const before = await api.issue({ issue: url })
        const rows: Rows = [['Issue', `#${number} ${before.title}`]]
        if (input.state) {
          rows.push([
            '状态',
            `${before.state === 'open' ? '开放' : '已关闭'} → ${input.state === 'open' ? '开放' : '已关闭'}`
          ])
        }
        if (input.addLabels?.length) {
          rows.push(['添加标签', input.addLabels.join('、')])
        }
        if (input.removeLabel) {
          rows.push(['移除标签', input.removeLabel])
        }
        if (input.comment) {
          rows.push(['发表评论', input.comment])
        }
        if (rows.length === 1) {
          throw new Error('请明确指定操作')
        }
        const title =
          input.state === 'closed'
            ? '请求关闭 Issue'
            : input.state === 'open'
              ? '请求重开 Issue'
              : '请求更新 Issue'
        if (!(await confirm(title, repo, rows))) {
          return declined
        }
        const now = await api.issue({ issue: url })
        if (JSON.stringify(now) !== JSON.stringify(before)) {
          throw new Error('审批期间 Issue 已变更')
        }
        await recheck()
        return JSON.stringify(
          (await api.finch(version, { action: 'update_issue', args: { ...input, issue: url } }))
            .data
        )
      }
    }
  }
  return { execute, confirm, repoName, recheck }
}
