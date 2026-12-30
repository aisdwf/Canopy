import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  deleteHarnessSession,
  listHarnessSessions,
  loadHarnessSession,
  saveHarnessSession
} from './history'

const SESSION_ID = '11111111-2222-3333-4444-555555555555'
const OTHER_ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'

const tempDirs: string[] = []
async function makeRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'canopy-harness-history-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

describe('harness session history', () => {
  it('persists, lists by workspace, preserves createdAt, and removes on empty rewind', async () => {
    const root = await makeRoot()
    const first = await saveHarnessSession(
      {
        sessionId: SESSION_ID,
        workspace: '/repo/worktree-a',
        worktreeId: 'wt-a',
        executionHostId: 'local',
        branch: 'feat/history',
        modelName: 'Model A',
        permissionMode: 'ask',
        messages: [{ role: 'user', content: 'Hello Finch' }]
      },
      root
    )
    expect(first?.title).toBe('Hello Finch')
    expect(first?.messageCount).toBe(1)

    const updated = await saveHarnessSession(
      {
        historyRevision: first?.historyRevision,
        sessionId: SESSION_ID,
        workspace: '/repo/worktree-a',
        worktreeId: 'wt-a',
        executionHostId: 'local',
        modelName: 'Model A',
        permissionMode: 'auto',
        messages: [
          { role: 'user', content: 'Hello Finch' },
          { role: 'assistant', content: 'Hi there!' }
        ]
      },
      root
    )
    expect(updated?.createdAt).toBe(first?.createdAt)
    expect(updated?.messageCount).toBe(2)

    await saveHarnessSession(
      {
        sessionId: OTHER_ID,
        workspace: '/repo/worktree-b',
        worktreeId: 'wt-b',
        executionHostId: 'local',
        permissionMode: 'ask',
        messages: [{ role: 'user', content: 'Other workspace' }]
      },
      root
    )

    const scoped = await listHarnessSessions(['/repo/worktree-a/'], root)
    expect(scoped.map((item) => item.sessionId)).toEqual([SESSION_ID])

    const all = await listHarnessSessions(undefined, root)
    expect(all).toHaveLength(2)

    const loaded = await loadHarnessSession(SESSION_ID, root)
    expect(loaded?.messages).toEqual([
      { role: 'user', content: 'Hello Finch' },
      { role: 'assistant', content: 'Hi there!' }
    ])
    expect(loaded?.permissionMode).toBe('auto')

    const rewound = await saveHarnessSession(
      {
        historyRevision: loaded?.historyRevision,
        sessionId: SESSION_ID,
        workspace: '/repo/worktree-a',
        worktreeId: 'wt-a',
        executionHostId: 'local',
        permissionMode: 'ask',
        messages: []
      },
      root
    )
    expect(rewound).toBeNull()
    expect(await loadHarnessSession(SESSION_ID, root)).toBeNull()

    expect(await deleteHarnessSession(OTHER_ID, root)).toBe(true)
    expect(await deleteHarnessSession(OTHER_ID, root)).toBe(false)
  })

  it('rejects a foreign or stale rewind, including an empty rewind racing a checkpoint', async () => {
    const root = await makeRoot()
    const input = {
      sessionId: SESSION_ID,
      workspace: '/demo',
      worktreeId: 'one',
      executionHostId: 'local',
      permissionMode: 'ask' as const,
      messages: [{ role: 'user' as const, content: 'original' }]
    }
    const saved = await saveHarnessSession(input, root)
    const rewind = { ...input, historyRevision: saved?.historyRevision, messages: [] }
    await expect(saveHarnessSession({ ...rewind, worktreeId: 'two' }, root)).rejects.toThrow(
      /changed/
    )
    const [write, stale] = await Promise.allSettled([
      saveHarnessSession({ ...rewind, messages: [{ role: 'user', content: 'newer' }] }, root),
      saveHarnessSession(rewind, root)
    ])
    expect(write.status).toBe('fulfilled')
    expect(stale.status).toBe('rejected')
    expect((await loadHarnessSession(SESSION_ID, root))?.messages).toEqual([
      { role: 'user', content: 'newer' }
    ])
    await deleteHarnessSession(SESSION_ID, root)
    await expect(
      saveHarnessSession({ ...input, historyRevision: saved?.historyRevision }, root)
    ).rejects.toThrow(/changed/)
  })

  it('preserves completed results and closes only unfinished calls after interruption', async () => {
    const root = await makeRoot()
    await saveHarnessSession(
      {
        sessionId: SESSION_ID,
        workspace: '/demo',
        worktreeId: 'one',
        executionHostId: 'local',
        permissionMode: 'ask',
        messages: [
          { role: 'user', content: 'create files' },
          {
            role: 'assistant',
            content: null,
            tool_calls: ['a', 'b'].map((id) => ({
              id,
              type: 'function' as const,
              function: { name: 'write', arguments: '{}' }
            }))
          },
          { role: 'tool', tool_call_id: 'a', content: 'saved' }
        ]
      },
      root
    )
    const recovered = await loadHarnessSession(SESSION_ID, root)
    expect(recovered?.messages.slice(2)).toEqual([
      { role: 'tool', tool_call_id: 'a', content: 'saved' },
      { role: 'tool', tool_call_id: 'b', content: expect.stringMatching(/Interrupted/) }
    ])
  })

  it('strips unexpected sensitive fields and rejects invalid session IDs', async () => {
    const root = await makeRoot()
    await saveHarnessSession(
      {
        sessionId: SESSION_ID,
        workspace: '/repo/worktree-a',
        worktreeId: 'wt-a',
        executionHostId: 'local',
        permissionMode: 'ask',
        apiKey: 'sk-secret-value',
        baseUrl: 'https://example.com',
        messages: [
          {
            role: 'user',
            content: 'Test prompt',
            apiKey: 'sk-nested-secret'
          } as never
        ]
      } as never,
      root
    )
    const raw = await readFile(join(root, `${SESSION_ID}.json`), 'utf8')
    expect(raw).not.toContain('sk-secret-value')
    expect(raw).not.toContain('sk-nested-secret')
    expect(raw).not.toContain('https://example.com')

    await expect(loadHarnessSession('../escape', root)).rejects.toThrow('Invalid Finch session ID')
    await expect(deleteHarnessSession('../escape', root)).rejects.toThrow(
      'Invalid Finch session ID'
    )
  })
})
