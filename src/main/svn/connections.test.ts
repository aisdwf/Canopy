import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { svnConnections } from './connections'

it('keeps a migrated connection and its credentials after its last watch is removed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'svn-connections-'))
  const path = join(root, 'projects.enc')
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (text) => Buffer.from(text),
    decryptString: (bytes) => bytes.toString()
  })
  try {
    const connectionUrl = 'https://svn.example.test/product'
    const credentials = { connectionUrl, username: 'reader', password: 'fixture-only' }
    const client = {
      ...credentials,
      id: '11111111-1111-4111-8111-111111111111',
      name: 'Client',
      url: 'https://svn.example.test/product/trunk/Client',
      prefix: '/trunk/Client'
    }
    const server = {
      ...credentials,
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Server',
      url: 'https://svn.example.test/product/trunk/Server',
      prefix: '/trunk/Server'
    }
    await writeFile(path, JSON.stringify([client, server]))
    const store = svnConnections(path)
    const before = await store.list()
    expect(before.connections).toHaveLength(1)
    expect(JSON.stringify(before)).not.toContain('fixture-only')
    await Promise.all([store.remove(client.id), store.remove(server.id)])
    const reopened = svnConnections(path)
    expect((await reopened.list()).projects).toEqual([])
    expect(await reopened.connection(before.connections[0].id)).toMatchObject({
      url: connectionUrl,
      username: 'reader',
      password: 'fixture-only'
    })
  } finally {
    _resetSecretStoreForTests()
    await rm(root, { recursive: true, force: true })
  }
})
