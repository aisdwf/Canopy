import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { boardConnectionPath, connection } from '../gitea/board-connection'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import type { GiteaIssue } from '../../shared/source-control/gitea-board'
import { parseGiteaReference } from '../../shared/source-control/gitea-workflow'
import { sendToAllFullWindows } from '../window/app-window-routing'
import { inCredentialFileOrder, stageCredentialFile } from '../credentials/credential-file-io'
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

export function registerGiteaBoard(ipc: IpcHandleRegistrar): void {
  const path = boardConnectionPath()
  let session: Session | undefined
  let generation = 0
  let account: { auth: BoardCredentials; version: string; login: string } | undefined

  function current(scope: string): Session {
    if (!session || session.scope !== scope) {
      throw new Error('Refresh the Gitea board')
    }
    return session
  }

  async function requireBoardWindow(event: Electron.IpcMainInvokeEvent) {
    const { isFullTrustWindowSender } = await import('../window/app-window-registry')
    if (!isFullTrustWindowSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Untrusted sender')
    }
  }

  function connectionChanged() {
    generation++
    account = undefined
    session = undefined
    sendToAllFullWindows('giteaBoard:connectionChanged')
  }

  function requireGeneration(version: number) {
    if (version !== generation) {
      throw new Error('Gitea connection changed')
    }
  }

  async function boardAuth(event: Electron.IpcMainInvokeEvent, version: number) {
    await requireBoardWindow(event)
    const { auth } = await inCredentialFileOrder(path, () => connection(path))
    requireGeneration(version)
    if (!auth) {
      throw new Error('Gitea is not configured')
    }
    return auth
  }

  async function activeAccount(event: Electron.IpcMainInvokeEvent) {
    const before = generation
    const auth = await boardAuth(event, before)
    if (
      !account ||
      account.auth.apiBaseUrl !== auth.apiBaseUrl ||
      account.auth.token !== auth.token
    ) {
      const login = await boardLogin(auth)
      requireGeneration(before)
      account = { auth, version: randomUUID(), login }
    }
    return account
  }
  ipc.handle('giteaBoard:account', async (event) => {
    const { auth, login, version } = await activeAccount(event)
    return { apiBaseUrl: auth.apiBaseUrl, login, version }
  })
  ipc.handle('giteaBoard:finch', async (event, version: string, request: unknown) => {
    const { runFinchGitea } = await import('../gitea/finch')
    async function approvedAccount() {
      const active = await activeAccount(event)
      if (active.version !== version) {
        throw new Error('Gitea 账号已切换，请重新确认')
      }
      return active.auth
    }
    return runFinchGitea(await approvedAccount(), request, approvedAccount)
  })
  ipc.handle('giteaBoard:preview', async (event, url: string) => {
    const version = generation
    const auth = await boardAuth(event, version)
    // A linked issue may be outside the board's assigned/created filters.
    const { runIssueAction } = await import('../gitea/workflow')
    const issue = await runIssueAction(auth, { issue: url })
    requireGeneration(version)
    return { issue, generation: version }
  })
  ipc.handle('giteaBoard:previewTimeline', async (event, url: string, version: number) => {
    const auth = await boardAuth(event, version)
    const ref = parseGiteaReference(url, auth.apiBaseUrl)
    const timeline = await boardTimeline(auth, ref)
    requireGeneration(version)
    return timeline
  })
  ipc.handle('giteaBoard:issue', async (event, action: unknown, scope?: string) => {
    await requireBoardWindow(event)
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
      connectionChanged()
    })
  )
  ipc.handle('giteaBoard:disconnect', () =>
    inCredentialFileOrder(path, async () => {
      await rm(path, { force: true })
      connectionChanged()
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
    requireGeneration(version)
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
