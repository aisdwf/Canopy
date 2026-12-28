import { expect, it } from 'vitest'
import { executeTool } from './harness-tools'

it('requires approval for SVN writes even in a full-access Finch session', async () => {
  const operation = { action: 'commit', paths: ['示例.ts'], message: '更新' }
  const denied = new Error('approval required')
  await expect(
    executeTool(
      {
        id: 'commit',
        type: 'function',
        function: { name: 'svn', arguments: JSON.stringify(operation) }
      },
      {
        files: { target: { kind: 'local' }, worktreeId: 'demo', worktreePath: '/example' },
        root: '/example',
        enabled: ['read', 'write', 'svn'],
        permissionMode: 'full-access',
        signal: new AbortController().signal,
        approve: async () => {
          throw denied
        },
        shell: async () => {
          throw new Error('unexpected shell')
        },
        workflow: async () => {
          throw new Error('unexpected workflow')
        },
        onChange: () => {}
      }
    )
  ).rejects.toBe(denied)
})
