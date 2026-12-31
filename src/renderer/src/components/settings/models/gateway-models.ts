import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  harnessBaseUrl,
  resolveThinking,
  type HarnessCapabilities,
  type HarnessCatalog,
  type HarnessGateway,
  type HarnessInput,
  type HarnessModel
} from '../../../../../shared/harness'

export const magpieUrl = 'http://127.0.0.1:3425/v1'

export function createGatewayModel(
  gateway: HarnessGateway,
  name: string,
  capabilities?: Record<string, HarnessCapabilities>
): HarnessInput['models'][number] {
  return {
    ...gateway,
    id: createNonSecureContextUuid(),
    model: name,
    ...(capabilities && Object.hasOwn(capabilities, name) ? capabilities[name] : {}),
    hasKey: Boolean(gateway.keySourceId)
  }
}

export function syncGatewayModels(
  saved: HarnessModel[],
  gateway: HarnessGateway,
  catalog: Extract<HarnessCatalog, { models: string[] }>,
  selectedId?: string
): HarnessInput['models'] {
  const base = harnessBaseUrl(gateway.baseUrl)
  const missing = new Set(catalog.models)
  const models = saved.map((item) => {
    if (
      harnessBaseUrl(item.baseUrl) !== base ||
      (selectedId && item.id !== selectedId) ||
      !Object.hasOwn(catalog.capabilities, item.model)
    ) {
      return item
    }
    missing.delete(item.model)
    const caps = catalog.capabilities[item.model]
    const next = {
      ...item,
      reasoningLevels: caps.reasoningLevels,
      thinkingHistory: caps.thinkingHistory,
      toolCall: caps.toolCall,
      vision: caps.vision,
      contextWindow: item.contextWindow ?? caps.contextWindow
    }
    return { ...next, thinking: resolveThinking(next) }
  })
  if (!selectedId) {
    for (const name of missing) {
      models.push(createGatewayModel(gateway, name, catalog.capabilities))
    }
  }
  return models
}
