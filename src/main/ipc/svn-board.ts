import { app, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { SvnDirectory } from '../../shared/source-control/svn-board'
import { svnConnections } from '../svn/connections'
import type { Store } from '../persistence/loading-store/store'
import { probeSvn } from '../svn/command'
import {
  fileDiff,
  history,
  projectUrl,
  directoryTrail,
  discoverDirectory,
  listDirectories,
  revisionChanges,
  type Directory,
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

function publicDirectory({ id, name, prefix }: Directory): SvnDirectory {
  return { id, name, path: prefix || '/' }
}

export function registerSvnBoard(ipc: IpcHandleRegistrar, store: Store) {
  const connections = svnConnections(join(app.getPath('userData'), 'svn-board', 'projects.enc'))
  const customSvnPath = () => store.getSettings().svnPath
  const browsers = new WeakMap<
    IpcMainInvokeEvent['sender'],
    { root: string; connectionId: string; nodes: Map<string, Directory> }
  >()
  const connecting = new WeakMap<IpcMainInvokeEvent['sender'], string>()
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
  async function projectFor(event: IpcMainInvokeEvent, id: unknown): Promise<Watch> {
    await authorize(event)
    const key = z.uuid().parse(id)
    const browser = browsers.get(event.sender)
    const preview = browser?.nodes.get(key)
    if (browser && preview) {
      const { username, password } = await connections.connection(browser.connectionId)
      return { ...preview, username, password }
    }
    return connections.project(key)
  }
  ipc.handle('svnBoard:list', async (event) => {
    await authorize(event)
    const [result, state] = await Promise.all([detect(true), connections.list()])
    return {
      ...state,
      client: result.client ? { source: result.client.source, version: result.version } : undefined,
      clientError: result.error
    }
  })
  ipc.handle('svnBoard:connect', async (event, raw: unknown) => {
    await authorize(event)
    const data = input.parse(raw)
    const url = projectUrl(data.url)
    let password = data.password
    if (data.reuse && !password) {
      const saved = await connections.connection(data.reuse)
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
    const connection = { id: randomUUID(), url, username: data.username, password }
    const location = await discoverDirectory(connection, await client())
    return connections.connect(connection, location)
  })
  ipc.handle('svnBoard:open', async (event, id: unknown) => {
    await authorize(event)
    const requestId = randomUUID()
    connecting.set(event.sender, requestId)
    const connection = await connections.connection(z.uuid().parse(id))
    const location = connection.location ?? (await discoverDirectory(connection, await client()))
    const trail = directoryTrail(connection.url, location)
    const current = trail.at(-1)!
    if (connecting.get(event.sender) !== requestId || event.sender.isDestroyed()) {
      throw new Error('SVN 连接已变更。')
    }
    browsers.set(event.sender, {
      root: current.id,
      connectionId: connection.id,
      nodes: new Map(trail.map((node) => [node.id, node]))
    })
    return {
      root: location.root,
      uuid: location.uuid,
      parents: trail.slice(0, -1).map(publicDirectory),
      directory: publicDirectory(current)
    }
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
    const { username, password } = await connections.connection(browser.connectionId)
    const children = await listDirectories({ ...parent, username, password }, await client())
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
    if (!browser) {
      throw new Error('请重新打开 SVN 连接。')
    }
    const selected = z
      .array(z.uuid())
      .min(1)
      .parse(ids)
      .map((id) => {
        const node = browser.nodes.get(id)
        if (!node) {
          throw new Error('请重新打开 SVN 连接。')
        }
        return node
      })
    return connections.watch(browser.connectionId, selected)
  })
  ipc.handle('svnBoard:remove', async (event, id: unknown) => {
    await authorize(event)
    await connections.remove(z.uuid().parse(id))
  })
  ipc.handle('svnBoard:removeConnection', async (event, id: unknown) => {
    await authorize(event)
    await connections.removeConnection(z.uuid().parse(id))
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
