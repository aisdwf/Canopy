import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import type { GiteaConnection } from '../../shared/source-control/gitea-board'
import { credentialFileExists, inCredentialFileOrder } from '../credentials/credential-file-io'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { getGiteaAuthSnapshot, getGiteaAuthConfig } from './auth-config'
import { boardCredentials, type BoardCredentials } from './issue-board'

export function boardConnectionPath(): string {
  return join(getProfileUserDataPath(), 'gitea-board', 'connection.enc')
}

export function readBoardConnection() {
  const path = boardConnectionPath()
  return inCredentialFileOrder(path, () => connection(path))
}

export async function connection(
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
