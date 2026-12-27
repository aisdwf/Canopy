import { z } from 'zod'
import { parseGiteaReference, type WorkflowIssue } from '../../shared/source-control/gitea-workflow'
import { mainSessionFetch } from '../network/main-session-fetch'
import { giteaAuthHeadersForBaseUrl } from './auth-config'
import { requestJsonAtBase } from './api-request'
import { pages, type BoardCredentials } from './issue-board'

const action = z.strictObject({
  issue: z.string().min(1),
  state: z.enum(['closed', 'open']).optional(),
  comment: z.string().trim().min(1).optional(),
  addLabels: z.array(z.string().trim().min(1)).optional(),
  dependsOnIssueForPr: z.string().min(1).optional()
})
const label = z.object({ id: z.number(), name: z.string() })
const issueSchema = z.object({
  id: z.number(),
  number: z.number(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.enum(['closed', 'open']),
  labels: label.array().nullish(),
  pull_request: z.unknown().optional()
})

export async function runIssueAction(
  auth: BoardCredentials,
  input: unknown
): Promise<WorkflowIssue> {
  const args = action.parse(input)
  const base = auth.apiBaseUrl
  const ref = parseGiteaReference(args.issue, base)
  const repo = `/repos/${ref.path}`
  const path = `${repo}/issues/${ref.number}`
  const options = { authConfig: auth, redirect: 'error' as const, timeoutMs: 20000 }
  async function write(target: string, method: 'POST' | 'PATCH', body: unknown) {
    const response = await mainSessionFetch(base + target, {
      method,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', ...giteaAuthHeadersForBaseUrl(base, auth) },
      body: JSON.stringify(body)
    })
    await response.body?.cancel()
    if (!response.ok) {
      throw new Error(`Gitea ${method} ${target} HTTP ${response.status}`)
    }
  }
  async function read() {
    const row = issueSchema.parse(await requestJsonAtBase(base, path, options, true))
    if (row.pull_request || row.number !== ref.number) {
      throw new Error('请挂载 Issue 链接')
    }
    return row
  }
  let row = await read()
  const additions = [...new Set(args.addLabels)].filter(
    (name) => !row.labels?.some((item) => item.name === name)
  )
  if (additions.length) {
    const labels = label.array().parse(await pages(auth, `${repo}/labels`))
    const ids = additions.map((name) => {
      const item = labels.find((entry) => entry.name === name)
      if (!item) {
        throw new Error(`找不到标签 ${name}`)
      }
      return item.id
    })
    await write(`${path}/labels`, 'POST', { labels: ids })
  }
  if (args.dependsOnIssueForPr) {
    const pr = parseGiteaReference(args.dependsOnIssueForPr, base, 'pulls')
    const prPath = `/repos/${pr.path}`
    z.object({ state: z.literal('open') }).parse(
      await requestJsonAtBase(base, `${prPath}/pulls/${pr.number}`, options, true)
    )
    const dependencies = `${prPath}/issues/${pr.number}/dependencies`
    const target = z.object({ id: z.literal(row.id), number: z.literal(ref.number) })
    const hasDependency = async () =>
      (await pages(auth, dependencies)).some((item) => target.safeParse(item).success)
    if (!(await hasDependency())) {
      await write(dependencies, 'POST', { owner: ref.owner, repo: ref.name, index: ref.number })
      if (!(await hasDependency())) {
        throw new Error('无法确认 PR 的 Issue 依赖，请检查依赖列表')
      }
    }
  }
  if (args.comment) {
    await write(`${path}/comments`, 'POST', { body: args.comment })
  }
  if (args.state && args.state !== row.state) {
    await write(path, 'PATCH', { state: args.state })
  }
  if (additions.length || args.state) {
    row = await read()
    if (args.state && row.state !== args.state) {
      throw new Error('Issue 状态更新未生效')
    }
  }
  return {
    url: ref.url,
    repo: ref.repo,
    number: ref.number,
    title: row.title,
    body: row.body ?? '',
    state: row.state,
    labels: row.labels?.map((item) => item.name) ?? []
  }
}
