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
type PrPlan = ReturnType<typeof toolSchemas.create_pr.parse> & {
  pushOnly?: boolean
  dependsOnIssue?: boolean
}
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
      latest.revision !== config.revision ||
      version !== account.version ||
      JSON.stringify(project) !== JSON.stringify(scope())
    ) {
      throw new Error('账号、项目或权限已变更，请重新确认')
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
  async function planPr(input: PrPlan, extra: Rows = [], existing?: string) {
    const { repo, head, base, title, body, issue, closeIssue, pushOnly } = input
    if (!pushOnly && !enabled.includes('create_pr')) {
      throw new Error('创建 PR 已关闭，请单独请求推送')
    }
    if (head === base || head.includes(':') || base.includes(':')) {
      throw new Error('请指定同仓库的不同分支')
    }
    const linked = issue ? ref(issue) : undefined
    if (closeIssue && !linked) {
      throw new Error('请明确指定要关闭的 Issue')
    }
    if (linked && !enabled.includes('update_issue')) {
      throw new Error('Issue 更新已关闭')
    }
    if (existing) {
      const pr = parseGiteaReference(existing, apiBaseUrl, 'pulls')
      if (pr.repo.toLowerCase() !== repo.toLowerCase()) {
        throw new Error('已有 PR 的仓库不一致')
      }
    }
    const rows: Rows = [...extra, ['标题', title]]
    if (!pushOnly) {
      rows.push(['分支', `${head} → ${base}`])
      if (existing) {
        rows.push(['已有 PR', existing])
      } else {
        rows.push(['正文', body])
      }
    }
    const depends = input.dependsOnIssue ?? Boolean(issue)
    if (linked && depends) {
      rows.push(['PR 依赖', linked.url])
    }
    if (linked && closeIssue) {
      rows.push(['关闭 Issue', linked.url])
    }
    const heading = pushOnly
      ? '请求推送任务分支'
      : existing
        ? '请求推送至已有 PR'
        : extra.length
          ? '请求推送并创建 PR'
          : '请求创建 PR'
    if (!repo || ref(`${repo}#1`).repo !== repo) {
      throw new Error('无法确认 Gitea 仓库')
    }
    if (!(await confirm(heading, repo, rows, linked?.repo))) {
      return
    }
    return async () => {
      await recheck()
      const url =
        existing ??
        (await api.finch(version, { action: 'create_pr', args: { repo, head, base, title, body } }))
          .url
      if (!url) {
        throw new Error('未返回 PR 链接')
      }
      if (linked) {
        try {
          await recheck()
          await api.finch(version, {
            action: depends ? 'link_issue' : 'update_issue',
            args: {
              issue: linked.url,
              ...(depends ? { dependsOnIssueForPr: url } : {}),
              state: closeIssue ? 'closed' : undefined
            }
          })
        } catch (error) {
          return { pr: url, issueError: String(error) }
        }
      }
      return { pr: url, issue: linked?.url, depends, closeIssue }
    }
  }
  async function execute(
    name: Exclude<WorkflowTool, 'prepare_pr' | 'set_task_stage'>,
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
      case 'create_pr': {
        const plan = await planPr(toolSchemas.create_pr.parse(args))
        return plan ? JSON.stringify(await plan()) : declined
      }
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
  return { execute, planPr, repoName, recheck }
}
