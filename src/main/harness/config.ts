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
  harnessProfiles,
  harnessTools,
  thinkingFormats,
  thinkingModes,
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
    models: z.array(
      z.object({
        id: z.uuid(),
        model: z.string().trim().min(1),
        profile: z.enum(harnessProfiles).optional(),
        thinking: z.enum(thinkingModes).optional(),
        thinkingFormat: z.enum(thinkingFormats).optional(),
        baseUrl: z.string().trim(),
        apiKey: z.string().trim().optional(),
        tools: z.array(z.enum(harnessTools))
      })
    )
  })
)
type Stored = z.infer<typeof schema>
export type Provider = Stored['models'][number]

export function endpoint(baseUrl: string): string {
  const url = URL.parse(baseUrl)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Enter an HTTP(S) base URL without credentials, query or fragment')
  }
  while (url.pathname.endsWith('/') && url.pathname.length > 1) {
    url.pathname = url.pathname.slice(0, -1)
  }
  if (!url.pathname.endsWith('/chat/completions')) {
    url.pathname = `${url.pathname === '/' ? '' : url.pathname}/chat/completions`
  }
  return url.href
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

export function summary(config: Stored): HarnessConfig {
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
    const next = schema.parse(input)
    if (previous.revision !== next.revision) {
      throw new Error(`Settings changed. Reopen ${AGENT_NAME} settings.`)
    }
    if (new Set(next.models.map((model) => model.id)).size !== next.models.length) {
      throw new Error('Duplicate model profile')
    }
    for (const model of next.models) {
      const target = endpoint(model.baseUrl)
      const old = previous.models.find((item) => item.id === model.id)
      if (model.apiKey === undefined && old && endpoint(old.baseUrl) === target) {
        model.apiKey = old.apiKey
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
