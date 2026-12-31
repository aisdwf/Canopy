import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { normalizeGitHubLabelList } from '../../shared/github/work-items/label-colors'
import type {
  GiteaIssue,
  GiteaSnapshot,
  GiteaTimeline
} from '../../shared/source-control/gitea-board'
import { normalizeGiteaApiBaseUrlSetting } from '../../shared/source-control/gitea-settings'
import { requestJsonAtBase, requestJsonPageAtBase } from './api-request'
import { normalizeGiteaApiBaseUrl } from './auth-config'

const user = lazyZodSchema(() => z.object({ login: z.string() }))
const repository = lazyZodSchema(() =>
  z.object({
    full_name: z.string().optional(),
    owner: z.union([user, z.string()]).nullish(),
    name: z.string().optional()
  })
)
const issue = lazyZodSchema(() =>
  z.object({
    repository,
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullish(),
    state: z.enum(['open', 'closed']),
    user: user.nullish(),
    assignees: user.array().nullish(),
    assignee: user.nullish(),
    labels: z
      .union([
        z.string(),
        z.object({ name: z.string(), color: z.string().optional().catch(undefined) })
      ])
      .array()
      .nullish(),
    comments: z.number().nullish(),
    created_at: z.string(),
    updated_at: z.string(),
    closed_at: z.string().nullish(),
    due_date: z.string().nullish(),
    pull_request: z.unknown().optional()
  })
)
const event = lazyZodSchema(() =>
  z.object({
    type: z.string().nullish(),
    user: user.nullish(),
    created_at: z.string(),
    body: z.string().nullish(),
    label: z.object({ name: z.string() }).nullish(),
    assignee: user.nullish()
  })
)

function repoName(repo: z.infer<typeof repository>): string {
  const owner = typeof repo.owner === 'string' ? repo.owner : repo.owner?.login
  const full = repo.full_name || (owner && repo.name ? `${owner}/${repo.name}` : '')
  const parts = full.split('/')
  if (
    parts.length !== 2 ||
    parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))
  ) {
    throw new Error('Invalid Gitea repository')
  }
  return full
}

function repoPath(repo: string): string {
  return repo.split('/').map(encodeURIComponent).join('/')
}

export function boardCredentials(url: string, token: string) {
  const base = normalizeGiteaApiBaseUrlSetting(url)
  if (!base || /[?#]/.test(url) || !/^[!-~]+$/.test(token.trim())) {
    throw new Error('Invalid Gitea connection')
  }
  return { apiBaseUrl: normalizeGiteaApiBaseUrl(base), token: token.trim() }
}

export type BoardCredentials = ReturnType<typeof boardCredentials>

function requestOptions(authConfig: BoardCredentials) {
  return { authConfig, redirect: 'error' as const, timeoutMs: 20000 }
}

export async function boardLogin(auth: BoardCredentials): Promise<string> {
  const data = await requestJsonAtBase(auth.apiBaseUrl, '/user', requestOptions(auth), true)
  return user.parse(data).login
}

export async function pages(
  auth: BoardCredentials,
  path: string,
  params: Record<string, string> = {}
): Promise<unknown[]> {
  const rows: unknown[] = []
  for (let page = 1; page <= 100; page++) {
    const result = await requestJsonPageAtBase(
      auth.apiBaseUrl,
      path,
      {
        ...requestOptions(auth),
        searchParams: { ...params, limit: 50, page }
      },
      true
    )
    if (!result || !Array.isArray(result.list)) {
      throw new Error('Invalid Gitea response')
    }
    rows.push(...result.list)
    if (!result.list.length || !(result.hasMore ?? result.list.length === 50)) {
      return rows
    }
  }
  throw new Error('Gitea pagination limit reached')
}

export async function boardRepos(auth: BoardCredentials): Promise<string[]> {
  const rows = await pages(auth, '/user/repos', { sort: 'updated' })
  return [...new Set(rows.map((row) => repoName(repository.parse(row))))].sort()
}

export async function boardSnapshot(
  auth: BoardCredentials,
  filterBy: 'board' | 'openAssignments' = 'board'
): Promise<GiteaSnapshot> {
  const login = await boardLogin(auth)
  const filters = filterBy === 'board' ? ['assigned', 'created'] : ['assigned']
  const states = filterBy === 'board' ? ['open', 'closed'] : ['open']
  const results = await Promise.allSettled(
    filters.flatMap((filter) =>
      states.map((state) =>
        pages(auth, '/repos/issues/search', {
          type: 'issues',
          state,
          [filter]: 'true'
        })
      )
    )
  )
  const issues = new Map<string, GiteaIssue>()
  const base = auth.apiBaseUrl.replace(/\/api\/v1$/i, '')
  let partial = false
  if (results.every((result) => result.status === 'rejected')) {
    throw results[0].reason
  }
  for (const result of results) {
    if (result.status === 'rejected') {
      partial = true
      continue
    }
    for (const raw of result.value) {
      const entry = issue.safeParse(raw)
      if (!entry.success) {
        partial = true
        continue
      }
      const row = entry.data
      if (row.pull_request) {
        continue
      }
      const repo = repoName(row.repository)
      const id = `${repo}#${row.number}`
      const due = Date.parse(row.due_date ?? '')
      const updated = Date.parse(row.updated_at)
      const created = Date.parse(row.created_at)
      const closedAt = Date.parse(row.closed_at ?? '')
      if (!Number.isFinite(created) || !Number.isFinite(updated)) {
        partial = true
        continue
      }
      if ((issues.get(id)?.updated ?? -1) >= updated) {
        continue
      }
      issues.set(id, {
        id,
        repo,
        number: row.number,
        title: row.title,
        body: row.body ?? '',
        state: row.state,
        url: `${base}/${repoPath(repo)}/issues/${row.number}`,
        author: row.user?.login ?? '',
        assignees: (row.assignees ?? (row.assignee ? [row.assignee] : [])).map((a) => a.login),
        ...normalizeGitHubLabelList(row.labels ?? []),
        comments: row.comments ?? 0,
        created,
        updated,
        closedAt: row.state === 'closed' && closedAt >= created ? closedAt : null,
        due: due > 0 ? due : null
      })
    }
  }
  return { scope: JSON.stringify([base, login]), login, issues: [...issues.values()], partial }
}

export async function boardTimeline(
  auth: BoardCredentials,
  item: Pick<GiteaIssue, 'repo' | 'number'>
): Promise<GiteaTimeline> {
  const path = `/repos/${repoPath(item.repo)}/issues/${item.number}`
  let commentsOnly = false
  const rows = await pages(auth, `${path}/timeline`).catch(async (error) => {
    if (!(error instanceof Error) || !/HTTP (404|405)$/.test(error.message)) {
      throw error
    }
    commentsOnly = true
    return pages(auth, `${path}/comments`)
  })
  const events = rows
    .map((raw) => {
      const row = event.parse(raw)
      const type = row.type || (row.body ? 'comment' : 'event')
      return {
        type,
        actor: row.user?.login ?? '',
        at: Date.parse(row.created_at),
        text: type === 'comment' ? (row.body ?? '') : (row.label?.name ?? row.assignee?.login ?? '')
      }
    })
    .filter((row) => Number.isFinite(row.at))
    .sort((a, b) => a.at - b.at)
  return { events, commentsOnly }
}
