import { app, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import type { SvnDirectory, SvnProject } from '../../shared/source-control/svn-board'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'
import type { Store } from '../persistence/loading-store/store'
import { probeSvn } from '../svn/command'
import {
  fileDiff,
  history,
  projectUrl,
  discoverDirectory,
  listDirectories,
  revisionChanges,
  type Watch
} from '../svn/history'
import type { IpcHandleRegistrar } from './lazy-ipc-group'

const revision = lazyZodSchema(() => z.number().int().positive().safe())
const input = lazyZodSchema(() =>
  z.strictObject({
    url: z.string().trim().max(4096),
    username: z
      .string()
      .trim()
      .max(512)
      .regex(/^[^\r\n\0]*$/),
    password: z
      .string()
      .max(4096)
      .regex(/^[^\r\n\0]*$/),
    reuse: z.string().uuid().optional()
  })
)
const change = lazyZodSchema(() =>
  z.strictObject({
    path: z.string().min(1).max(4096),
    action: z.enum(['M', 'D', 'R', 'A']),
    directory: z.boolean()
  })
)

function publicProject({ id, name, url, username, connectionUrl, temporary }: Watch): SvnProject {
  return { id, name, url, username, connectionUrl, temporary }
}

function publicDirectory({ id, name, prefix }: Watch): SvnDirectory {
  return { id, name, path: prefix || '/' }
}

function lookup(projects: Watch[], id: unknown) {
  const project = projects.find((item) => item.id === id)
  if (!project) {
    throw new Error('追踪目录已变更，请刷新。')
  }
  return project
}

async function load(path: string): Promise<Watch[]> {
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
  return JSON.parse(json)
}

async function persist(path: string, projects: Watch[]) {
  if (!projects.length) {
    return rm(path, { force: true })
  }
  const store = getSecretStore()
  if (!store.isEncryptionAvailable() || store.describeProtectionGap()) {
    throw new Error('系统安全存储不可用，无法保存 SVN 认证。')
  }
  const json = JSON.stringify(projects)
  const data = store.encryptStringAsync
    ? await store.encryptStringAsync(json)
    : store.encryptString(json)
  await stageCredentialFile(path, data, { createDirectory: true, durable: true })
}

export function registerSvnBoard(ipc: IpcHandleRegistrar, store: Store) {
  const path = join(app.getPath('userData'), 'svn-board', 'projects.enc')
  const customSvnPath = () => store.getSettings().svnPath
  const browsers = new WeakMap<
    IpcMainInvokeEvent['sender'],
    { root: string; nodes: Map<string, Watch> }
  >()
  const connecting = new WeakMap<IpcMainInvokeEvent['sender'], string>()
  let temporary: Watch[] = []
  let detected: ReturnType<typeof probeSvn> | undefined
  let detectedPath: string | undefined
  function detect(refresh = false) {
    const custom = customSvnPath()
    if (!detected || refresh || detectedPath !== custom) {
      detectedPath = custom
      detected = probeSvn(custom)
    }
    return detected
  }
  async function client() {
    const result = await detect()
    if (!result.client) {
      throw new Error(result.error || '找不到 SVN 客户端，请检查工具设置。')
    }
    return result.client
  }
  async function authorize(event: IpcMainInvokeEvent) {
    const { isFullTrustWindowSender } = await import('../window/app-window-registry')
    if (!isFullTrustWindowSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Untrusted sender')
    }
  }
  function readSaved() {
    return load(path).catch(() => null)
  }
  async function projectFor(event: IpcMainInvokeEvent, id: unknown) {
    await authorize(event)
    const key = z.string().uuid().parse(id)
    const preview = browsers.get(event.sender)?.nodes.get(key)
    if (preview) {
      return preview
    }
    return inCredentialFileOrder(
      path,
      async () => temporary.find((item) => item.id === key) ?? lookup(await load(path), key)
    )
  }
  ipc.handle('svnBoard:list', async (event) => {
    await authorize(event)
    const [result, state] = await Promise.all([
      detect(true),
      inCredentialFileOrder(path, async () => {
        const saved = await readSaved()
        const overrides = new Set(temporary.map((item) => item.id))
        return {
          projects: [...(saved ?? []).filter((item) => !overrides.has(item.id)), ...temporary].map(
            publicProject
          ),
          storageError:
            saved === null ? '无法读取已保存的 SVN 认证。请检查系统安全存储后刷新。' : undefined
        }
      })
    ])
    return {
      ...state,
      client: result.client ? { source: result.client.source, version: result.version } : undefined,
      clientError: result.error
    }
  })
  ipc.handle('svnBoard:connect', async (event, raw: unknown) => {
    await authorize(event)
    const requestId = randomUUID()
    connecting.set(event.sender, requestId)
    const data = input.parse(raw)
    const url = projectUrl(data.url)
    let password = data.password
    if (data.reuse && !password) {
      const saved = await projectFor(event, data.reuse)
      const oldUrl = new URL(saved.url)
      const next = new URL(url)
      if (
        oldUrl.protocol !== next.protocol ||
        oldUrl.host !== next.host ||
        saved.username !== data.username
      ) {
        throw new Error('仅可复用相同协议、服务器和用户名的认证。')
      }
      password = saved.password
    }
    if (password && !data.username) {
      throw new Error('请输入 SVN 用户名。')
    }
    const { watch, root, uuid } = await discoverDirectory(
      { id: requestId, name: '', url, username: data.username, password },
      await client()
    )
    if (connecting.get(event.sender) !== requestId || event.sender.isDestroyed()) {
      throw new Error('SVN 连接已变更。')
    }
    browsers.set(event.sender, { root: watch.id, nodes: new Map([[watch.id, watch]]) })
    return { root, uuid, directory: publicDirectory(watch) }
  })
  ipc.handle('svnBoard:disconnect', async (event, id: unknown) => {
    await authorize(event)
    if (browsers.get(event.sender)?.root === id) {
      browsers.delete(event.sender)
    }
  })
  ipc.handle('svnBoard:directories', async (event, id: unknown) => {
    await authorize(event)
    const browser = browsers.get(event.sender)
    const parent = browser?.nodes.get(z.string().uuid().parse(id))
    if (!browser || !parent) {
      throw new Error('请重新连接 SVN。')
    }
    const children = await listDirectories(parent, await client())
    const known = new Map(Array.from(browser.nodes.values(), (node) => [node.url, node]))
    return children.map((child) => {
      const node = known.get(child.url) ?? child
      browser.nodes.set(node.id, node)
      return publicDirectory(node)
    })
  })
  ipc.handle('svnBoard:watch', async (event, ids: unknown) => {
    await authorize(event)
    const browser = browsers.get(event.sender)
    const selected = z
      .array(z.string().uuid())
      .min(1)
      .parse(ids)
      .map((id) => {
        const node = browser?.nodes.get(id)
        if (!node) {
          throw new Error('请重新连接 SVN。')
        }
        return node
      })
    return inCredentialFileOrder(path, async () => {
      const saved = await readSaved()
      const all = [...temporary, ...(saved ?? [])]
      const existing = new Map(
        all.filter((item) => item.username === selected[0].username).map((item) => [item.url, item])
      )
      const updates = new Map<string, Watch>()
      for (const node of selected) {
        const previous = existing.get(node.url)
        const id = previous?.id ?? randomUUID()
        const watch = { ...node, id, name: previous?.name ?? node.name }
        updates.set(id, watch)
        existing.set(node.url, watch)
      }
      const connection = selected[0]
      for (const item of all) {
        if (
          item.connectionUrl === connection.connectionUrl &&
          item.username === connection.username &&
          !updates.has(item.id)
        ) {
          updates.set(item.id, { ...item, temporary: undefined, password: connection.password })
        }
      }
      const remaining = temporary.filter((item) => !updates.has(item.id))
      const next = [...updates.values()]
      try {
        if (!saved) {
          throw new Error('SVN 认证不可用。')
        }
        await persist(path, [...saved.filter((item) => !updates.has(item.id)), ...next])
        temporary = remaining
      } catch {
        temporary = [...remaining, ...next.map((item) => ({ ...item, temporary: true }))]
      }
      return next[0].id
    })
  })
  ipc.handle('svnBoard:remove', async (event, id: unknown) => {
    await authorize(event)
    return inCredentialFileOrder(path, async () => {
      const saved = await readSaved()
      if (saved?.some((item) => item.id === id)) {
        await persist(
          path,
          saved.filter((item) => item.id !== id)
        )
      } else {
        lookup(temporary, id)
      }
      temporary = temporary.filter((item) => item.id !== id)
    })
  })
  ipc.handle('svnBoard:log', async (event, id: unknown, before: unknown, latestOnly: unknown) => {
    const project = await projectFor(event, id)
    return history(
      project,
      await client(),
      revision.optional().parse(before),
      latestOnly === true ? 1 : 50
    )
  })
  ipc.handle('svnBoard:changes', async (event, id: unknown, rev: unknown) => {
    const project = await projectFor(event, id)
    return revisionChanges(project, await client(), revision.parse(rev))
  })
  ipc.handle('svnBoard:diff', async (event, id: unknown, rev: unknown, file: unknown) => {
    const project = await projectFor(event, id)
    return fileDiff(project, revision.parse(rev), change.parse(file), await client())
  })
}
