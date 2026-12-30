import { AGENT_NAME } from '../../shared/app-lifecycle/identity/app-identity'
import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import { lstat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'
import { createEncryptedApiKeyFileStore } from '../credentials/encrypted-api-key-file-store'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import {
  harnessBaseUrl,
  harnessProfiles,
  harnessTools,
  thinkingFormats,
  isThinkingMode,
  reasoningLevelPattern,
  sessionTools,
  workflowTools,
  type ThinkingMode,
  type HarnessConfig,
  type HarnessInput
} from '../../shared/harness'

const store = createEncryptedApiKeyFileStore({
  fileName: 'harness.enc',
  envelopePrefix: 'myharness:v1:',
  providerLabel: AGENT_NAME,
  logScope: 'harness'
})
const schema = lazyZodSchema(() =>
  z.object({
    revision: z.string(),
    crossProjectWrites: z.boolean().optional(),
    tools: z.array(z.enum(sessionTools)).optional(),
    models: z.array(
      z.object({
        id: z.uuid(),
        model: z.string().trim().min(1),
        displayName: z.string().trim().optional(),
        temperature: z.number().min(0).max(2).optional(),
        maxTokens: z.number().int().positive().optional(),
        contextWindow: z.number().int().positive().optional(),
        profile: z.enum(harnessProfiles).optional(),
        thinking: z.custom<ThinkingMode>(isThinkingMode).optional(),
        reasoningLevels: z.array(z.string().regex(reasoningLevelPattern)).optional(),
        vision: z.boolean().optional(),
        toolCall: z.boolean().optional(),
        thinkingFormat: z.enum(thinkingFormats).optional(),
        baseUrl: z.string().trim(),
        apiKey: z.string().trim().optional(),
        tools: z.array(z.enum(harnessTools)).optional()
      })
    )
  })
)
type Stored = z.infer<typeof schema>
export type Provider = Stored['models'][number]

export function withToolSettings(config: Stored): Stored & Pick<HarnessConfig, 'tools'> {
  if (config.tools) {
    const tools = [...config.tools]
    if (config.crossProjectWrites === undefined) {
      if (tools.includes('get_issue')) {
        tools.push('search_issues')
      }
      if (tools.includes('update_issue')) {
        tools.push('discuss_issue')
      }
      if (tools.includes('prepare_pr')) {
        tools.push('create_pr')
      }
    }
    return { ...config, crossProjectWrites: config.crossProjectWrites ?? false, tools }
  }
  // Preserve differing legacy permissions until the user applies a shared tool selection.
  const common = harnessTools.filter((name) =>
    config.models.length
      ? config.models.every((model) => model.tools?.includes(name))
      : name !== 'shell'
  )
  const models = config.models.map(({ tools, ...model }) => {
    if (!tools) {
      throw new Error('Missing model tool settings')
    }
    return tools.every((name) => common.includes(name)) ? model : { ...model, tools }
  })
  return {
    ...config,
    crossProjectWrites: false,
    models,
    tools: [...common, 'svn', ...workflowTools]
  }
}

export function endpoint(baseUrl: string): string {
  const base = harnessBaseUrl(baseUrl)
  if (!base) {
    throw new Error('Enter an HTTP(S) base URL without credentials, query or fragment')
  }
  return `${base}/chat/completions`
}

export function savedGatewayKey(config: Stored, id: string, baseUrl: string): string {
  const source = config.models.find((entry) => entry.id === id)
  if (!source?.apiKey || endpoint(source.baseUrl) !== endpoint(baseUrl)) {
    throw new Error('Saved key does not match this gateway')
  }
  return source.apiKey
}

async function existingEntry(path: string): Promise<Stats | undefined> {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined
    }
    throw error
  }
}

async function importLegacyFinchConfig(): Promise<void> {
  const { path, envelopePrefix } = store.envelopeFile()
  await inCredentialFileOrder(path, async () => {
    const root = join(homedir(), '.orca')
    const legacy = join(root, 'harness.enc')
    if (await existingEntry(path)) {
      return
    }
    if (!(await existingEntry(root))?.isDirectory() || !(await existingEntry(legacy))?.isFile()) {
      return
    }
    const raw = await readFile(legacy, 'utf8')
    if (
      !raw.startsWith(envelopePrefix) ||
      !/^(encrypted|plaintext):[A-Za-z0-9+/]+={0,2}$/.test(raw.slice(envelopePrefix.length))
    ) {
      return
    }
    await stageCredentialFile(path, raw, { createDirectory: true, durable: true, exclusive: true })
  })
}

export async function readConfig(): Promise<Stored> {
  await importLegacyFinchConfig()
  const raw = await store.read()
  return raw ? schema.parse(JSON.parse(raw)) : { revision: '', models: [] }
}

export function summary(stored: Stored): HarnessConfig {
  const config = withToolSettings(stored)
  return {
    ...config,
    models: config.models.map(({ apiKey, ...model }) => ({ ...model, hasKey: Boolean(apiKey) }))
  }
}

let saving = false
export async function saveConfig(input: HarnessInput): Promise<HarnessConfig> {
  if (saving) {
    throw new Error('Settings are being saved in another window')
  }
  saving = true
  try {
    const previous = await readConfig()
    const next = withToolSettings(schema.parse(input))
    if (previous.revision !== next.revision) {
      throw new Error(`Settings changed. Reopen ${AGENT_NAME} settings.`)
    }
    if (new Set(next.models.map((model) => model.id)).size !== next.models.length) {
      throw new Error('Duplicate model profile')
    }
    for (const [index, model] of next.models.entries()) {
      const target = endpoint(model.baseUrl)
      const old = previous.models.find((item) => item.id === model.id)
      const sourceId = input.models[index].keySourceId
      if (model.apiKey === undefined && sourceId) {
        model.apiKey = savedGatewayKey(previous, sourceId, model.baseUrl)
      } else if (model.apiKey === undefined && old && endpoint(old.baseUrl) === target) {
        model.apiKey = old.apiKey
      }
      if (old && (old.model !== model.model || endpoint(old.baseUrl) !== target)) {
        model.id = randomUUID()
      }
      if (model.apiKey && !getSecretStore().isEncryptionAvailable()) {
        throw new Error('System encryption is unavailable. Cannot save API key.')
      }
    }
    next.revision = randomUUID()
    await store.save(JSON.stringify(next))
    return summary(next)
  } finally {
    saving = false
  }
}
