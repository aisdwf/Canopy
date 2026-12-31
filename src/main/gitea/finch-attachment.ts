import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { FinchGiteaResult } from '../../shared/source-control/gitea-board'
import { readFetchResponseBytesWithinLimit } from '../../shared/network/fetch-response-body'
import { mainSessionFetch } from '../network/main-session-fetch'
import { giteaAuthHeadersForBaseUrl } from './auth-config'
import type { BoardCredentials } from './issue-board'

export const asset = lazyZodSchema(() =>
  z.object({ uuid: z.uuid(), name: z.string(), size: z.number() })
)

export async function readAttachment(
  auth: BoardCredentials,
  item: z.infer<typeof asset>,
  vision: boolean
): Promise<FinchGiteaResult> {
  const url = `${auth.apiBaseUrl.replace(/\/api\/v1\/?$/i, '')}/attachments/${item.uuid}`
  const info = { ...item, url }
  const image = /\.(png|jpe?g|webp)$/i.test(item.name)
  const text = /\.(txt|log|csv|json|md|ya?ml|xml|diff|patch)$/i.test(item.name)
  const max = image ? 2_097_152 : 131072
  if (image && !vision) {
    return { data: { ...info, notice: '当前模型未声明识图能力，仅提供链接' } }
  }
  if ((!text && !image) || item.size > max) {
    return { data: { ...info, notice: '仅提供下载链接' } }
  }
  try {
    const response = await mainSessionFetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: giteaAuthHeadersForBaseUrl(auth.apiBaseUrl, auth)
    })
    if (!response.ok) {
      await response.body?.cancel()
      return { data: { ...info, notice: '下载失败' } }
    }
    const bytes = await readFetchResponseBytesWithinLimit(response, max)
    if (text) {
      return {
        data: {
          ...info,
          text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).slice(0, 9000)
        }
      }
    }
    const mime = response.headers.get('content-type')?.split(';')[0]
    if (mime && ['image/png', 'image/jpeg', 'image/webp'].includes(mime)) {
      return {
        data: { ...info, notice: '仅当本轮附有图片时才能分析其内容' },
        image: `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
      }
    }
  } catch {
    /* Attachment failures must not interrupt the turn. */
  }
  return { data: { ...info, notice: '无法读取附件，仅提供链接' } }
}
