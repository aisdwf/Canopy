import { expect, it } from 'vitest'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { normalizeProjectGroups } from '../../../../../shared/project/groups/project-groups'
import type { WorktreeLineage } from '../../../../../shared/worktree/lineage-types'
import { resolveProjectScope } from './project-scope'

it('only a live same-host child instance in the group can be a writable target', () => {
  const groups = normalizeProjectGroups([
    { id: 'product', name: 'Product' },
    { id: 'services', parentGroupId: 'product', name: 'Services' }
  ])
  const repos = ['web', 'api', 'other'].map((id) => ({
    id,
    path: `/src/${id}`,
    displayName: id,
    badgeColor: '',
    addedAt: 0,
    projectGroupId: id === 'web' ? 'product' : id === 'api' ? 'services' : null
  }))
  const parent = makeWorktree({
    id: 'task',
    repoId: 'web',
    path: '/tasks/web',
    instanceId: 'p',
    hostId: 'local'
  })
  const child = makeWorktree({
    id: 'child',
    repoId: 'api',
    path: '/tasks/api',
    instanceId: 'c',
    hostId: 'local'
  })
  const baseline = makeWorktree({
    ...child,
    id: 'main',
    path: '/src/api',
    instanceId: 'b',
    isMainWorktree: true
  })
  const edge: WorktreeLineage = {
    worktreeId: 'child',
    worktreeInstanceId: 'c',
    parentWorktreeId: 'task',
    parentWorktreeInstanceId: 'p',
    origin: 'manual',
    capture: { source: 'manual-action', confidence: 'explicit' },
    createdAt: 1
  }
  const targets = (row: typeof child) =>
    resolveProjectScope(parent, repos, groups, [parent, row, baseline], {
      child: edge,
      main: { ...edge, worktreeId: 'main', worktreeInstanceId: 'b' }
    })?.targets.map((item) => [item.target, item.relation])
  expect(targets(child)).toEqual([
    ['c', 'child'],
    ['base:api', 'baseline']
  ])
  for (const row of [
    { ...child, instanceId: 'new' },
    { ...child, hostId: 'ssh:remote' as const },
    { ...child, repoId: 'other' },
    { ...child, isArchived: true }
  ]) {
    expect(targets(row)).toEqual([['base:api', 'baseline']])
  }
})
