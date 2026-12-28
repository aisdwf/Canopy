import type { WorkspaceAttachment } from '../worktree/types'

export type WorkflowIssue = {
  url: string
  repo: string
  number: number
  title: string
  body: string
  state: 'open' | 'closed'
  labels: string[]
}

export type IssueAction = {
  issue: string
  state?: 'closed' | 'open'
  comment?: string
  addLabels?: string[]
  removeLabel?: string
  dependsOnIssueForPr?: string
}

export function parseGiteaReference(
  input: string,
  apiBaseUrl: string,
  kind: 'issues' | 'pulls' = 'issues'
) {
  const base = apiBaseUrl.replace(/\/api\/v1\/?$/i, '').replace(/\/+$/, '')
  const value = input.trim()
  let reference = value
  if (/^https?:\/\//i.test(value)) {
    const url = new URL(value)
    const server = new URL(base)
    const prefix = `${server.pathname.replace(/\/+$/, '')}/`
    if (
      url.username ||
      url.password ||
      url.origin !== server.origin ||
      !url.pathname.startsWith(prefix)
    ) {
      throw new Error('链接与当前 Gitea 服务器不匹配')
    }
    const [owner, repo, type, number, ...rest] = url.pathname
      .slice(prefix.length)
      .replace(/\/+$/, '')
      .split('/')
    if (!owner || !repo || type !== kind || rest.length) {
      throw new Error('无效的 Gitea 链接')
    }
    reference = `${decodeURIComponent(owner)}/${decodeURIComponent(repo)}#${number}`
  }
  const match = /^([\p{L}\p{N}_.-]+)\/([\p{L}\p{N}_.-]+)#([1-9]\d*)$/u.exec(reference)
  if (
    !match ||
    /^\.{1,2}$/.test(match[1]) ||
    /^\.{1,2}$/.test(match[2]) ||
    !Number.isSafeInteger(Number(match[3]))
  ) {
    throw new Error('请填写 Gitea 链接或 owner/repo#123')
  }
  const [, owner, name, index] = match
  const path = `${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
  return {
    owner,
    name,
    repo: `${owner}/${name}`,
    path,
    number: Number(index),
    url: `${base}/${path}/${kind}/${index}`
  }
}

export function isWorkflowIssue(item: WorkspaceAttachment): boolean {
  return item.provider === 'gitea' && item.type === 'issue'
}

export function issueAttachment(issue: WorkflowIssue): WorkspaceAttachment {
  return {
    provider: 'gitea',
    type: 'issue',
    number: issue.number,
    identifier: `${issue.repo}#${issue.number}`,
    url: issue.url,
    title: issue.title
  }
}
