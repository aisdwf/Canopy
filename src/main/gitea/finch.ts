import { z } from 'zod'
import { toolSchemas } from '../../shared/harness-tools'
import type { FinchGiteaResult } from '../../shared/source-control/gitea-board'
import { parseGiteaReference } from '../../shared/source-control/gitea-workflow'
import { asset, readAttachment } from './finch-attachment'
import { readFetchResponseJsonWithinLimit } from '../../shared/network/fetch-response-body'
import { mainSessionFetch } from '../network/main-session-fetch'
import { giteaAuthHeadersForBaseUrl } from './auth-config'
import { requestJsonAtBase } from './api-request'
import type { BoardCredentials } from './issue-board'
import { runIssueAction } from './workflow'

const requestSchema = z.strictObject({
  action: z.enum([
    'search_issues',
    'get_issue',
    'create_issue',
    'update_issue',
    'create_pr',
    'link_issue'
  ]),
  args: z.unknown(),
  project: z.array(z.string()).optional(),
  vision: z.boolean().optional()
})
const summary = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  state: z.string(),
  repository: z.object({ full_name: z.string() }).nullish(),
  pull_request: z.unknown().optional(),
  html_url: z.string().optional(),
  labels: z.array(z.object({ name: z.string() })).nullish()
})
const event = z.object({
  id: z.number(),
  user: z.object({ login: z.string() }).nullish(),
  body: z.string().nullish(),
  type: z.string().nullish(),
  created_at: z.string().optional(),
  assets: asset.array().nullish(),
  ref_issue: summary.nullish(),
  issue_url: z.string().optional()
})
const limit = 15
function repoRef(repo: string, auth: BoardCredentials) {
  return parseGiteaReference(`${repo}#1`, auth.apiBaseUrl)
}
function read(
  auth: BoardCredentials,
  path: string,
  searchParams?: Record<string, string | number>,
  allowNotFound?: true
) {
  return requestJsonAtBase(
    auth.apiBaseUrl,
    path,
    { authConfig: auth, redirect: 'error', timeoutMs: 20000, searchParams, allowNotFound },
    true
  )
}
async function search(auth: BoardCredentials, args: unknown, project: string[]) {
  const {
    query,
    repo,
    number,
    state = 'all',
    labels,
    page = 1
  } = toolSchemas.search_issues.parse(args)
  const params = {
    type: 'issues',
    state,
    page,
    limit,
    ...(query ? { q: query } : {}),
    ...(labels?.length ? { labels: labels.join(',') } : {})
  }
  const found = new Map<
    string,
    { repo: string; number: number; title: string; state: string; url: string; labels?: string[] }
  >()
  function add(row: z.infer<typeof summary>, name = row.repository?.full_name) {
    if (!name || row.pull_request || (number && row.number !== number)) {
      return
    }
    const ref = parseGiteaReference(`${name}#${row.number}`, auth.apiBaseUrl)
    found.set(ref.url.toLowerCase(), {
      repo: name,
      number: ref.number,
      title: row.title,
      state: row.state,
      url: ref.url,
      labels: row.labels?.map((item) => item.name)
    })
  }
  async function inRepo(name: string) {
    const path = `/repos/${repoRef(name, auth).path}/issues`
    if (number) {
      const row = await read(auth, `${path}/${number}`, undefined, true)
      if (row) {
        add(summary.parse(row), name)
      }
      return false
    }
    const rows = summary.array().parse(await read(auth, path, params))
    for (const row of rows) {
      add(row, name)
    }
    return rows.length === limit
  }
  if (repo) {
    return { more: await inRepo(repo), issues: [...found.values()] }
  }
  let more = false
  let partial = false
  let names = project.slice(0, 6)
  if (number) {
    const repos = z
      .array(z.object({ full_name: z.string() }))
      .parse(await read(auth, '/user/repos', { limit, page, sort: 'updated' }))
    names = [...new Set([...(page === 1 ? names : []), ...repos.map((item) => item.full_name)])]
    more = repos.length === limit
  }
  for (let index = 0; index < names.length; index += 4) {
    const batch = await Promise.allSettled(names.slice(index, index + 4).map(inRepo))
    partial ||= batch.some((item) => item.status === 'rejected')
    more ||= batch.some((item) => item.status === 'fulfilled' && item.value)
  }
  if (!number) {
    const rows = summary.array().parse(await read(auth, '/repos/issues/search', params))
    more ||= rows.length === limit
    for (const row of rows) {
      add(row)
    }
  }
  const priority = (entry: { repo: string }) => {
    const index = project.findIndex((name) => name.toLowerCase() === entry.repo.toLowerCase())
    return index === -1 ? project.length : index
  }
  return {
    page,
    more,
    partial,
    issues: [...found.values()].sort((a, b) => priority(a) - priority(b))
  }
}

async function getIssue(
  auth: BoardCredentials,
  args: unknown,
  vision: boolean
): Promise<FinchGiteaResult> {
  const {
    issue,
    section = 'detail',
    page = 1,
    attachment: uuid,
    commentId
  } = toolSchemas.get_issue.parse(args)
  const ref = parseGiteaReference(issue ?? '', auth.apiBaseUrl)
  const path = `/repos/${ref.path}/issues/${ref.number}`
  const row = summary
    .extend({
      body: z.string().nullish(),
      assets: asset.array().nullish(),
      comments: z.number().optional()
    })
    .parse(await read(auth, path))
  if (row.pull_request || row.number !== ref.number) {
    throw new Error('请指定 Issue')
  }
  if (section === 'detail') {
    return {
      data: {
        repo: ref.repo,
        url: ref.url,
        number: ref.number,
        title: row.title,
        state: row.state,
        labels: row.labels?.map((item) => item.name),
        body: row.body?.slice((page - 1) * 8000, page * 8000),
        more: (row.body?.length ?? 0) > page * 8000,
        comments: row.comments,
        attachments: row.assets
      }
    }
  }
  const params = { page, limit }
  if (section === 'attachment') {
    let assets = row.assets
    if (commentId) {
      const comment = event.parse(
        await read(auth, `/repos/${ref.path}/issues/comments/${commentId}`)
      )
      if (comment.issue_url !== auth.apiBaseUrl + path) {
        throw new Error('无法确认评论所属 Issue')
      }
      assets = comment.assets
    }
    const item = assets?.find((entry) => entry.uuid === uuid)
    if (!item) {
      throw new Error('找不到指定附件')
    }
    return readAttachment(auth, item, vision)
  }
  if (section === 'pulls') {
    const sources = await Promise.allSettled(
      ['timeline', 'dependencies', 'blocks'].map(async (name) => {
        const raw = await read(auth, `${path}/${name}`, params)
        const rows =
          name === 'timeline'
            ? event
                .array()
                .parse(raw)
                .flatMap((item) => (item.ref_issue ? [item.ref_issue] : []))
            : summary.array().parse(raw)
        return rows
          .filter((entry) => entry.pull_request)
          .map(({ number, title, state, html_url }) => ({
            number,
            title,
            state,
            url: html_url,
            source: name
          }))
      })
    )
    return {
      data: {
        page,
        partial: sources.some((item) => item.status === 'rejected'),
        pulls: sources.flatMap((item) => (item.status === 'fulfilled' ? item.value : []))
      }
    }
  }
  const events = event.array().parse(await read(auth, `${path}/${section}`, params))
  return { data: { page, more: events.length === limit, events } }
}

export async function runFinchGitea(
  auth: BoardCredentials,
  request: unknown
): Promise<FinchGiteaResult> {
  const { action, args, project = [], vision = false } = requestSchema.parse(request)
  if (action === 'search_issues') {
    return { data: await search(auth, args, project) }
  }
  if (action === 'get_issue') {
    return getIssue(auth, args, vision)
  }
  if (action === 'update_issue') {
    return { data: await runIssueAction(auth, toolSchemas.update_issue.parse(args)) }
  }
  if (action === 'link_issue') {
    return {
      data: await runIssueAction(
        auth,
        z
          .strictObject({
            issue: z.string(),
            dependsOnIssueForPr: z.string(),
            state: z.literal('closed').optional()
          })
          .parse(args)
      )
    }
  }
  const input =
    action === 'create_pr'
      ? toolSchemas.create_pr.parse(args)
      : toolSchemas.create_issue.parse(args)
  const repo = repoRef(input.repo, auth)
  const kind = action === 'create_issue' ? 'issues' : 'pulls'
  const body = {
    title: input.title,
    body: input.body,
    ...('head' in input && 'base' in input ? { head: input.head, base: input.base } : {})
  }
  const response = await mainSessionFetch(`${auth.apiBaseUrl}/repos/${repo.path}/${kind}`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      'Content-Type': 'application/json',
      ...giteaAuthHeadersForBaseUrl(auth.apiBaseUrl, auth)
    },
    body: JSON.stringify(body)
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Gitea ${kind} HTTP ${response.status}`)
  }
  const { number } = z
    .object({ number: z.number().int().positive() })
    .parse(await readFetchResponseJsonWithinLimit(response, 2_097_152))
  const { url } = parseGiteaReference(`${input.repo}#${number}`, auth.apiBaseUrl, kind)
  return { data: { url, number, repo: input.repo }, url }
}
