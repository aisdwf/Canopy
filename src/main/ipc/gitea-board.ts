import { app } from 'electron'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import type { GiteaConnection, GiteaIssue } from '../../shared/source-control/gitea-board'
import {
  credentialFileExists,
  inCredentialFileOrder,
  stageCredentialFile
} from '../credentials/credential-file-io'
import { getGiteaAuthSnapshot, getGiteaAuthConfig } from '../gitea/auth-config'
import {
  boardCredentials,
  boardLogin,
  boardRepos,
  boardSnapshot,
  boardTimeline,
  type BoardCredentials
} from '../gitea/issue-board'
import type { IpcHandleRegistrar } from './lazy-ipc-group'

type Session = { scope: string; auth: BoardCredentials; issues: Map<string, GiteaIssue> }

async function connection(
  path: string
): Promise<{ status: GiteaConnection; auth?: BoardCredentials }> {
  if (await credentialFileExists(path)) {
    const store = getSecretStore()
    const raw = await readFile(path)
    const json = store.decryptStringAsync
      ? await store.decryptStringAsync(raw)
      : store.decryptString(raw)
    const saved: BoardCredentials = JSON.parse(json)
    const auth = boardCredentials(saved.apiBaseUrl, saved.token)
    return { auth, status: { url: auth.apiBaseUrl, saved: true, configured: true } }
  }
  const snapshot = await getGiteaAuthSnapshot()
  await snapshot.firstRun
  const { apiBaseUrl, token } = snapshot.firstRun ? await getGiteaAuthConfig() : snapshot.config
  const auth = apiBaseUrl && token ? boardCredentials(apiBaseUrl, token) : undefined
  return { auth, status: { url: apiBaseUrl ?? '', saved: false, configured: !!auth } }
}

export function registerGiteaBoard(ipc: IpcHandleRegistrar): void {
  const path = join(app.getPath('userData'), 'gitea-board', 'connection.enc')
  let session: Session | undefined
  let generation = 0

  function current(scope: string): Session {
    if (!session || session.scope !== scope) {
      throw new Error('Refresh the Gitea board')
    }
    return session
  }

  ipc.handle('giteaBoard:issue', async (event, action: unknown, scope?: string) => {
    const { isFullTrustWindowSender } = await import('../window/app-window-registry')
    if (!isFullTrustWindowSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Untrusted sender')
    }
    const { auth } =
      scope === undefined
        ? await inCredentialFileOrder(path, () => connection(path))
        : current(scope)
    if (!auth) {
      throw new Error('请先连接 Gitea Issue 看板')
    }
    const { runIssueAction } = await import('../gitea/workflow')
    return runIssueAction(auth, action)
  })
  ipc.handle('giteaBoard:status', () =>
    inCredentialFileOrder(path, async () => (await connection(path)).status)
  )
  ipc.handle('giteaBoard:connect', (_, url: string, token: string) =>
    inCredentialFileOrder(path, async () => {
      const auth = boardCredentials(url, token)
      const store = getSecretStore()
      if (!store.isEncryptionAvailable() || store.describeProtectionGap()) {
        throw new Error('Gitea secure storage unavailable')
      }
      await boardLogin(auth)
      const json = JSON.stringify(auth)
      const data = store.encryptStringAsync
        ? await store.encryptStringAsync(json)
        : store.encryptString(json)
      await stageCredentialFile(path, data, { createDirectory: true, durable: true })
      generation++
      session = undefined
    })
  )
  ipc.handle('giteaBoard:disconnect', () =>
    inCredentialFileOrder(path, async () => {
      await rm(path, { force: true })
      generation++
      session = undefined
    })
  )
  ipc.handle('giteaBoard:load', async () => {
    const { auth, version } = await inCredentialFileOrder(path, async () => ({
      ...(await connection(path)),
      version: generation
    }))
    if (!auth) {
      throw new Error('Gitea is not configured')
    }
    const snapshot = await boardSnapshot(auth)
    if (version !== generation) {
      throw new Error('Gitea connection changed')
    }
    session = {
      auth,
      scope: snapshot.scope,
      issues: new Map(snapshot.issues.map((item) => [item.id, item]))
    }
    return snapshot
  })
  ipc.handle('giteaBoard:repos', (_, scope: string) => boardRepos(current(scope).auth))
  function currentIssue(scope: string, id: string) {
    const { auth, issues } = current(scope)
    const item = issues.get(id)
    if (!item) {
      throw new Error('Unknown Gitea issue')
    }
    return { auth, item }
  }
  ipc.handle('giteaBoard:labels', async (_, scope: string, id: string) => {
    const { auth, item } = currentIssue(scope, id)
    const { repositoryLabels } = await import('../gitea/workflow')
    return (await repositoryLabels(auth, item.url)).map((entry) => entry.name)
  })
  ipc.handle('giteaBoard:timeline', (_, scope: string, id: string) => {
    const { auth, item } = currentIssue(scope, id)
    return boardTimeline(auth, item)
  })
}
