import {
  harnessBaseUrl,
  reasoningLevelPattern,
  type HarnessApi,
  type HarnessCapabilities,
  type HarnessCatalog
} from '../../shared/harness'
import { readFetchResponseJsonWithinLimit } from '../../shared/network/fetch-response-body'
import { readConfig, savedGatewayKey } from './config'

function capabilities(entry: Record<string, unknown>, key?: string): HarnessCapabilities {
  const result: HarnessCapabilities = {}
  const parameters = entry.supported_parameters
  if (Array.isArray(parameters) && parameters.includes('preserve_thinking')) {
    result.thinkingHistory = parameters.includes('thinking_display') ? 'summarized' : 'preserve'
  }
  const size =
    entry.max_model_len ?? entry.context_length ?? entry.context_window ?? entry.max_input_tokens
  if (typeof size === 'number' && Number.isSafeInteger(size) && size > 0) {
    result.contextWindow = size
  }
  if (typeof entry.tool_call === 'boolean') {
    result.toolCall = entry.tool_call
  }
  const modalities =
    entry.input_modalities ??
    (entry.architecture as { input_modalities?: unknown } | undefined)?.input_modalities
  const vision = entry.vision ?? entry.supports_vision
  if (typeof vision === 'boolean') {
    result.vision = vision
  } else if (Array.isArray(modalities)) {
    result.vision = modalities.includes('image')
  }
  const levels = new Set<string>()
  for (const source of [
    entry.reasoning_levels,
    entry.supported_reasoning_levels,
    entry.supported_reasoning_efforts
  ]) {
    if (!Array.isArray(source)) {
      continue
    }
    for (const item of source) {
      const level = typeof item === 'string' ? item : item?.effort
      if (
        typeof level === 'string' &&
        reasoningLevelPattern.test(level) &&
        !(key && level.includes(key))
      ) {
        levels.add(level)
      }
    }
  }
  if (entry.reasoning === false) {
    result.reasoningLevels = []
  } else if (levels.size) {
    result.reasoningLevels = [...levels]
  }
  return result
}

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
    response = await fetch(`${base.replace(/\/responses$/, '')}/models`, {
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
    const models = new Map<string, HarnessCapabilities>()
    for (const entry of body.data) {
      const id = typeof entry?.id === 'string' ? entry.id.trim() : ''
      if (id && id.length <= 512 && !/[\r\n]/.test(id) && !(key && id.includes(key))) {
        models.set(id, capabilities(entry, key))
      }
    }
    if (!models.size && body.data.length) {
      return { error: 'format' }
    }
    return { models: [...models.keys()], capabilities: Object.fromEntries(models) }
  } catch {
    return { error: signal.aborted ? 'timeout' : 'format' }
  }
}
