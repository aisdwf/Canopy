import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { errorMessage } from '../../shared/errors/error-message'
import { toolSchemas } from '../../shared/harness-tools'
import type { FinchGiteaResult } from '../../shared/source-control/gitea-board'
import { parseGiteaReference } from '../../shared/source-control/gitea-workflow'
import { readFetchResponseJsonWithinLimit } from '../../shared/network/fetch-response-body'
import { mainSessionFetch } from '../network/main-session-fetch'
import { giteaAuthHeadersForBaseUrl } from './auth-config'
import { requestJsonPageAtBase } from './api-request'
import type { BoardCredentials } from './issue-board'

async function post(auth: BoardCredentials, path: string, body: unknown) {
  const response = await mainSessionFetch(auth.apiBaseUrl + path, {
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
    throw new Error(`Gitea POST ${path} HTTP ${response.status}`)
  }
  return readFetchResponseJsonWithinLimit(response, 2_097_152)
}

const branch = lazyZodSchema(() =>
  z.object({
    ref: z.string().min(1),
    repo: z.object({ full_name: z.string().min(1) }).nullable()
  })
)
const pull = lazyZodSchema(() =>
  z.object({
    number: z.number().int().positive(),
    state: z.enum(['open', 'closed', 'merged']),
    merged: z.boolean().optional(),
    merged_at: z.string().nullish(),
    head: branch,
    base: branch
  })
)
const pullQueues = new Map<string, Promise<void>>()
export type ApprovedAccount = () => Promise<BoardCredentials>

export async function createPr(
  auth: BoardCredentials,
  args: unknown,
  approvedAccount: ApprovedAccount
) {
  const { repo, head, base, title, body } = toolSchemas.create_pr.parse(args)
  const path = `/repos/${parseGiteaReference(`${repo}#1`, auth.apiBaseUrl).path}/pulls`
  const name = repo.toLowerCase()
  const key = JSON.stringify([auth.apiBaseUrl, name, head, base])
  function matches(row: z.infer<typeof pull>) {
    return (
      row.state === 'open' &&
      !row.merged &&
      !row.merged_at &&
      row.head.ref === head &&
      row.base.ref === base &&
      row.head.repo?.full_name.toLowerCase() === name &&
      row.base.repo?.full_name.toLowerCase() === name
    )
  }
  async function existing() {
    const limit = 50
    for (let page = 1; page <= 100; page++) {
      const result = await requestJsonPageAtBase(
        auth.apiBaseUrl,
        path,
        {
          authConfig: await approvedAccount(),
          redirect: 'error',
          timeoutMs: 20000,
          searchParams: { state: 'open', head, base, page, limit }
        },
        true
      )
      if (!result || !Array.isArray(result.list)) {
        throw new Error('无法确认 Gitea 开放 PR 列表')
      }
      const found = pull.array().parse(result.list).find(matches)
      if (found || !result.list.length || !(result.hasMore ?? result.list.length === limit)) {
        await approvedAccount()
        return found
      }
    }
    throw new Error('Gitea 开放 PR 列表过长，无法完成查重')
  }
  function result(number: number, prStatus: FinchGiteaResult['prStatus']) {
    const { url } = parseGiteaReference(`${repo}#${number}`, auth.apiBaseUrl, 'pulls')
    return { data: { url, number, repo }, url, prStatus }
  }
  return runKeyedSerializedOperation(pullQueues, key, async () => {
    const found = await existing()
    if (found) {
      return result(found.number, 'existing')
    }
    try {
      const created = pull.parse(await post(auth, path, { head, base, title, body }))
      if (!matches(created)) {
        throw new Error('Gitea 返回的 PR 与请求不符')
      }
      return result(created.number, 'created')
    } catch (error) {
      // A concurrent creator or lost POST response can leave the requested PR open.
      const recovered = await existing().catch((reason: unknown) => {
        throw new Error(`创建 PR 后无法确认结果，请重新查重：${errorMessage(reason)}`)
      })
      if (recovered) {
        return result(recovered.number, 'recovered')
      }
      throw new Error(
        `未确认 ${repo} ${head} → ${base} 的 PR 创建成功，重试时会重新查重：${errorMessage(error)}`
      )
    }
  })
}

export async function createIssue(auth: BoardCredentials, args: unknown) {
  const { repo, title, body } = toolSchemas.create_issue.parse(args)
  const path = `/repos/${parseGiteaReference(`${repo}#1`, auth.apiBaseUrl).path}/issues`
  const { number } = z
    .object({ number: z.number().int().positive() })
    .parse(await post(auth, path, { title, body }))
  const { url } = parseGiteaReference(`${repo}#${number}`, auth.apiBaseUrl)
  return { data: { url, number, repo }, url }
}
