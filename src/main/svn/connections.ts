import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'
import type { Connection, Directory, RepositoryLocation, Watch } from './history'

type SavedConnection = Connection & {
  location?: RepositoryLocation
  directories: Directory[]
}

const savedSchema = lazyZodSchema(() => {
  const credentials = z.object({ username: z.string(), password: z.string() })
  const directory = z.object({
    id: z.uuid(),
    url: z.string(),
    name: z.string(),
    prefix: z.string()
  })
  const legacy = directory.extend({ ...credentials.shape, connectionUrl: z.string().optional() })
  const connection = credentials.extend({
    id: z.uuid(),
    url: z.string(),
    location: z
      .object({ root: z.string(), uuid: z.string(), name: z.string(), prefix: z.string() })
      .optional(),
    directories: z.array(directory)
  })
  return z.union([
    z.object({ version: z.literal(2), connections: z.array(connection) }),
    z.array(legacy)
  ])
})

function parseConnections(json: string): SavedConnection[] {
  const data = savedSchema.parse(JSON.parse(json))
  if (!Array.isArray(data)) {
    return data.connections
  }
  const connections: SavedConnection[] = []
  for (const { connectionUrl, username, password, ...directory } of data) {
    const url = connectionUrl ?? directory.url
    let entry = connections.find((item) => item.url === url && item.username === username)
    if (!entry) {
      // The first watch gives a legacy connection a stable ID until its first save.
      entry = { id: directory.id, url, username, password, directories: [] }
      connections.push(entry)
    }
    entry.directories.push(directory)
  }
  return connections
}

async function load(path: string) {
  let raw: Buffer
  try {
    raw = await readFile(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }
  const store = getSecretStore()
  const json = store.decryptStringAsync
    ? await store.decryptStringAsync(raw)
    : store.decryptString(raw)
  return parseConnections(json)
}

async function persist(path: string, connections: SavedConnection[]) {
  if (!connections.length) {
    return rm(path, { force: true })
  }
  const store = getSecretStore()
  if (!store.isEncryptionAvailable() || store.describeProtectionGap()) {
    throw new Error('系统安全存储不可用，无法保存 SVN 认证。')
  }
  const json = JSON.stringify({ version: 2, connections })
  const data = store.encryptStringAsync
    ? await store.encryptStringAsync(json)
    : store.encryptString(json)
  await stageCredentialFile(path, data, { createDirectory: true, durable: true })
}

function findConnection(connections: SavedConnection[], id: string) {
  const entry = connections.find((item) => item.id === id)
  if (!entry) {
    throw new Error('SVN 连接已变更，请刷新。')
  }
  return entry
}

function owner(connections: SavedConnection[], id: string) {
  const entry = connections.find((item) => item.directories.some((dir) => dir.id === id))
  if (!entry) {
    throw new Error('追踪目录已变更，请刷新。')
  }
  return entry
}

export function svnConnections(path: string) {
  const temporary = new Map<string, SavedConnection>()
  function access<T>(
    run: (all: SavedConnection[], saved: SavedConnection[] | null) => T | Promise<T>
  ) {
    return inCredentialFileOrder(path, async () => {
      const saved = await load(path).catch(() => null)
      const all = [
        ...(saved ?? []).filter((item) => !temporary.has(item.id)),
        ...temporary.values()
      ]
      return run(all, saved)
    })
  }
  async function save(saved: SavedConnection[] | null, entry: SavedConnection) {
    if (saved) {
      try {
        const next = new Map(saved.map((item) => [item.id, item]))
        next.set(entry.id, entry)
        await persist(path, [...next.values()])
        temporary.delete(entry.id)
        return
      } catch {
        // Keep just this connection in memory when secure storage is unavailable.
      }
    }
    temporary.set(entry.id, entry)
  }
  return {
    list: () =>
      access((all, saved) => ({
        connections: all.map(({ id, url, username }) => ({
          id,
          url,
          username,
          temporary: temporary.has(id)
        })),
        projects: all.flatMap(({ id: connectionId, username, directories }) =>
          directories.map(({ id, name, url }) => ({
            id,
            name,
            url,
            username,
            connectionId,
            temporary: temporary.has(connectionId)
          }))
        ),
        storageError:
          saved === null ? '无法读取已保存的 SVN 认证。请检查系统安全存储后刷新。' : undefined
      })),
    connection: (id: string) => access((all) => findConnection(all, id)),
    project: (id: string): Promise<Watch> =>
      access((all) => {
        const { username, password, directories } = owner(all, id)
        return { ...directories.find((dir) => dir.id === id)!, username, password }
      }),
    connect: (input: Connection, location: RepositoryLocation) =>
      access(async (all, saved) => {
        const existing = all.find(
          (item) => item.url === input.url && item.username === input.username
        )
        const id = existing?.id ?? input.id
        await save(saved, { ...input, id, location, directories: existing?.directories ?? [] })
        return id
      }),
    watch: (connectionId: string, selected: Directory[]) =>
      access(async (all, saved) => {
        const entry = findConnection(all, connectionId)
        const directories = new Map(entry.directories.map((dir) => [dir.url, dir]))
        for (const node of selected) {
          if (!directories.has(node.url)) {
            directories.set(node.url, { ...node, id: randomUUID() })
          }
        }
        await save(saved, { ...entry, directories: [...directories.values()] })
        return directories.get(selected[0].url)!.id
      }),
    remove: (id: string) =>
      access(async (all, saved) => {
        const entry = owner(all, id)
        const next = { ...entry, directories: entry.directories.filter((dir) => dir.id !== id) }
        if (saved?.some((item) => item.id === entry.id)) {
          await persist(
            path,
            saved.map((item) => (item.id === entry.id ? next : item))
          )
          temporary.delete(entry.id)
        } else {
          temporary.set(entry.id, next)
        }
      }),
    removeConnection: (id: string) =>
      access(async (all, saved) => {
        findConnection(all, id)
        if (saved?.some((item) => item.id === id)) {
          await persist(
            path,
            saved.filter((item) => item.id !== id)
          )
        }
        temporary.delete(id)
      })
  }
}
