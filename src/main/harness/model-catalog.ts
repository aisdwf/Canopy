import { harnessBaseUrl, type HarnessApi, type HarnessCatalog } from '../../shared/harness'
import { readFetchResponseJsonWithinLimit } from '../../shared/network/fetch-response-body'
import { readConfig, savedGatewayKey } from './config'

export async function listModels(
  input: Parameters<HarnessApi['listModels']>[0]
): Promise<HarnessCatalog> {
  const base = harnessBaseUrl(input.baseUrl)
  if (!base) {
    return { error: 'invalidUrl' }
  }
  let key = input.apiKey?.trim()
  if (key === undefined && input.keySourceId) {
    try {
      const config = await readConfig()
      if (config.revision !== input.revision) {
        return { error: 'credentials' }
      }
      key = savedGatewayKey(config, input.keySourceId, input.baseUrl)
    } catch {
      return { error: 'credentials' }
    }
  }
  const signal = AbortSignal.timeout(15000)
  let response: Response
  try {
    response = await fetch(`${base}/models`, {
      redirect: 'error',
      signal,
      headers: key ? { Authorization: `Bearer ${key}` } : {}
    })
  } catch {
    return { error: signal.aborted ? 'timeout' : 'network' }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    return { error: 'http', status: response.status }
  }
  try {
    const body = await readFetchResponseJsonWithinLimit<{ data?: unknown }>(response, 2_097_152)
    if (!Array.isArray(body?.data)) {
      return { error: 'format' }
    }
    const models = new Set<string>()
    const contextWindows = new Map<string, number>()
    for (const entry of body.data) {
      const id = typeof entry?.id === 'string' ? entry.id.trim() : ''
      if (id && id.length <= 512 && !/[\r\n]/.test(id) && !(key && id.includes(key))) {
        models.add(id)
        const size = entry.max_model_len ?? entry.context_length ?? entry.context_window
        if (Number.isSafeInteger(size) && size > 0) {
          contextWindows.set(id, size)
        }
      }
    }
    if (!models.size && body.data.length) {
      return { error: 'format' }
    }
    return { models: [...models], contextWindows: Object.fromEntries(contextWindows) }
  } catch {
    return { error: signal.aborted ? 'timeout' : 'format' }
  }
}
