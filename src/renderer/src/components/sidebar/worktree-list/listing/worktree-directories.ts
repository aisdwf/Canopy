import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import type { GroupHeaderRow, WorktreeRow } from '../../../../../../shared/sidebar-list/row-types'
import { isProjectSectionGroupKey } from '../../../../../../shared/sidebar-list/sections/group-keys'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { resolveConfiguredWorktreeBasePaths } from '../../../../../../shared/worktree/paths/configured-worktree-base-path'
import { buildKnownOrcaWorkspaceLayouts } from '../../../../../../shared/worktree/visibility/ownership'
import {
  getRuntimePathBasename,
  normalizeRuntimePathForComparison,
  relativePathInsideRoot,
  resolveRuntimePath
} from '../../../../../../shared/file-access/cross-platform-path'

type Layout = Pick<GlobalSettings, 'workspaceDir' | 'nestWorkspaces' | 'workspaceDirHistory'>
const prefix = 'worktree-directory:'

export function isWorktreeDirectory(key: string): boolean {
  return key.startsWith(prefix)
}

export function worktreeDirectory(worktree: Worktree, repo: Repo | undefined, settings: Layout) {
  if (!repo || repo.kind === 'folder' || worktree.isMainWorktree) {
    return undefined
  }
  const path = worktree.taskFolderRoot || worktree.path
  const name = getRuntimePathBasename(repo.path).replace(/\.git$/, '')
  const roots = buildKnownOrcaWorkspaceLayouts(settings, repo).map((layout) =>
    layout.nestWorkspaces ? resolveRuntimePath(layout.path, name) : layout.path
  )
  roots.push(...resolveConfiguredWorktreeBasePaths(repo), repo.path)
  for (const root of roots) {
    const relative = relativePathInsideRoot(root, path)
    if (relative === null) {
      continue
    }
    const end = relative.lastIndexOf('/')
    if (end <= 0) {
      return undefined
    }
    const label = relative.slice(0, end)
    const directory = normalizeRuntimePathForComparison(resolveRuntimePath(root, label))
    const key =
      prefix + JSON.stringify([worktree.hostId ?? repo.executionHostId, repo.id, directory])
    return { key, label }
  }
  return undefined
}

export function groupWorktreeDirectories(
  rows: HostSectionRow[],
  repoMap: ReadonlyMap<string, Repo>,
  settings: Layout,
  collapsed: ReadonlySet<string>
): HostSectionRow[] {
  const result: HostSectionRow[] = []
  const groups = new Map<string, { header: GroupHeaderRow; members: HostSectionRow[] }>()
  let current: HostSectionRow[] = result
  function flush() {
    for (const { header, members } of groups.values()) {
      result.push(header)
      if (!collapsed.has(header.key)) {
        result.push(...members)
      }
    }
    groups.clear()
    current = result
  }
  function destination(row: WorktreeRow) {
    if (!isProjectSectionGroupKey(row.sectionKey)) {
      return result
    }
    const repo = repoMap.get(row.worktree.repoId)
    const owner = row.repo && repo?.path !== row.repo.path ? row.repo : repo
    const directory = worktreeDirectory(row.worktree, owner, settings)
    if (!directory) {
      return result
    }
    let group = groups.get(directory.key)
    if (!group) {
      group = {
        header: {
          type: 'header',
          ...directory,
          icon: { kind: 'project' },
          projectGroupDepth: row.groupDepth + 1,
          count: 0
        },
        members: []
      }
      groups.set(directory.key, group)
    }
    group.header.count++
    return group.members
  }
  for (const row of rows) {
    if (row.type === 'header' || row.type === 'host-header') {
      flush()
    }
    if (row.type !== 'item' && row.type !== 'folder-workspace') {
      result.push(row)
      continue
    }
    // A root and all its lineage children move together, even across repositories.
    if (row.depth === 0) {
      current = row.type === 'item' ? destination(row) : result
    }
    current.push(current === result ? row : { ...row, groupDepth: row.groupDepth + 1 })
  }
  flush()
  return result
}
