import { app, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import type { SvnProject } from '../../shared/source-control/svn-board'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'
import type { Store } from '../persistence/loading-store/store'
import { resolveSvn } from '../svn/command'
import { fileDiff, history, projectUrl, verifyProject, type Watch } from '../svn/history'
import type { IpcHandleRegistrar } from './lazy-ipc-group'

const revision = z.number().int().positive().safe()
const input = z.strictObject({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(160),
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
const change = z.strictObject({
  path: z.string().min(1).max(4096),
  action: z.enum(['M', 'D', 'R', 'A']),
  directory: z.boolean()
})

function publicProject({ id, name, url, username }: Watch): SvnProject {
  return { id, name, url, username }
}

function lookup(projects: Watch[], id: unknown) {
  const project = projects.find((item) => item.id === id)
  if (!project) {
    throw new Error('监视项目已变更，请刷新。')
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
  async function read<T>(event: IpcMainInvokeEvent, run: (projects: Watch[]) => T) {
    const { isFullTrustWindowSender } = await import('../window/app-window-registry')
    if (!isFullTrustWindowSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Untrusted sender')
    }
    return inCredentialFileOrder(path, async () => run(await load(path)))
  }
  ipc.handle('svnBoard:list', async (event) => {
    const resolved = await resolveSvn({ customPath: customSvnPath() })
    return {
      projects: await read(event, (projects) => projects.map(publicProject)),
      installed: Boolean(resolved),
      ...(resolved ? { source: resolved.source } : {})
    }
  })
  ipc.handle('svnBoard:save', (event, raw: unknown) =>
    read(event, async (projects) => {
      const data = input.parse(raw)
      const url = projectUrl(data.url)
      const previous = data.id ? lookup(projects, data.id) : undefined
      const saved = data.reuse ? lookup(projects, data.reuse) : previous
      let password = data.password
      if (!password && data.username && saved?.username === data.username) {
        const oldUrl = new URL(saved.url)
        const next = new URL(url)
        if (oldUrl.protocol === next.protocol && oldUrl.host === next.host) {
          password = saved.password
        } else if (data.reuse) {
          throw new Error('仅可复用相同协议和服务器的认证。')
        }
      }
      if (password && !data.username) {
        throw new Error('请输入 SVN 用户名。')
      }
      const project = await verifyProject(
        {
          id: previous?.id ?? randomUUID(),
          name: data.name,
          url,
          username: data.username,
          password
        },
        customSvnPath()
      )
      if (previous) {
        projects[projects.indexOf(previous)] = project
      } else {
        projects.push(project)
      }
      await persist(path, projects)
      return publicProject(project)
    })
  )
  ipc.handle('svnBoard:remove', (event, id: unknown) =>
    read(event, async (projects) => {
      const removed = lookup(projects, id)
      await persist(
        path,
        projects.filter((project) => project !== removed)
      )
    })
  )
  ipc.handle('svnBoard:log', async (event, id: unknown, before: unknown) => {
    const project = await read(event, (projects) => lookup(projects, id))
    return history(project, revision.optional().parse(before), undefined, customSvnPath())
  })
  ipc.handle('svnBoard:diff', async (event, id: unknown, rev: unknown, file: unknown) => {
    const project = await read(event, (projects) => lookup(projects, id))
    return fileDiff(project, revision.parse(rev), change.parse(file), customSvnPath())
  })
}
