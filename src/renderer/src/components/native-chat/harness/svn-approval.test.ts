import { expect, it } from 'vitest'
import { setAgentFullAccessPolicy } from '../../../../../shared/agent-launch/permissions/agent-full-access-policy'
import { effectiveFinchPermission, executeTool } from './harness-tools'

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

it('delegation respects both session choices and the effective team ceiling', () => {
  expect(effectiveFinchPermission('full-access', 'ask')).toBe('ask')
  expect(effectiveFinchPermission('ask', 'auto')).toBe('ask')
  expect(effectiveFinchPermission('full-access', 'auto')).toBe('auto')
  setAgentFullAccessPolicy(() => true)
  try {
    expect(effectiveFinchPermission('auto', 'full-access')).toBe('ask')
    expect(effectiveFinchPermission('full-access', 'auto')).toBe('ask')
  } finally {
    setAgentFullAccessPolicy(() => false)
  }
})
