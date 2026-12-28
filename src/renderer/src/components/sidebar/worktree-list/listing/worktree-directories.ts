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
  normalizeRuntimePathSeparators,
  relativePathInsideRoot,
  resolveRuntimePath,
  trimRuntimePathTrailingSlash
} from '../../../../../../shared/file-access/cross-platform-path'

type Layout = Pick<GlobalSettings, 'workspaceDir' | 'nestWorkspaces' | 'workspaceDirHistory'>
const prefix = 'worktree-directory:'

export function isWorktreeDirectory(key: string): boolean {
  return key.startsWith(prefix)
}

function parentDirectory(rawPath: string): string | undefined {
  const normalized = trimRuntimePathTrailingSlash(normalizeRuntimePathSeparators(rawPath))
  const slash = normalized.lastIndexOf('/')
  if (slash === -1) {
    return undefined
  }
  if (slash === 0) {
    return normalized.length > 1 ? '/' : undefined
  }
  const parent = normalized.slice(0, slash)
  return /^[a-z]:$/i.test(parent) ? `${parent}/` : parent
}

function branchGroupLabel(branch: string | undefined): string | undefined {
  if (!branch) {
    return undefined
  }
  const normalized = normalizeRuntimePathSeparators(branch)
    .replace(/^refs\/heads\//i, '')
    .replace(/^\/+|\/+$/g, '')
  const end = normalized.lastIndexOf('/')
  return end > 0 ? normalized.slice(0, end) : undefined
}

export function worktreeDirectory(worktree: Worktree, repo: Repo | undefined, settings: Layout) {
  if (!repo || repo.kind === 'folder' || worktree.isMainWorktree) {
    return undefined
  }
  const hostId = worktree.hostId ?? repo.executionHostId
  const path = worktree.taskFolderRoot || worktree.path
  const name = getRuntimePathBasename(repo.path).replace(/\.git$/, '')
  const roots = buildKnownOrcaWorkspaceLayouts(settings, repo).map((layout) =>
    layout.nestWorkspaces ? resolveRuntimePath(layout.path, name) : layout.path
  )
  roots.push(...resolveConfiguredWorktreeBasePaths(repo), repo.path)
  const repoParent = parentDirectory(repo.path)
  if (repoParent) {
    roots.push(repoParent)
  }
  for (const root of roots) {
    const relative = relativePathInsideRoot(root, path)
    if (relative === null) {
      continue
    }
    const end = relative.lastIndexOf('/')
    if (end <= 0) {
      break
    }
    const label = relative.slice(0, end)
    const directory = normalizeRuntimePathForComparison(resolveRuntimePath(root, label))
    const key = prefix + JSON.stringify([hostId, repo.id, directory])
    return { key, label }
  }
  const branchLabel = branchGroupLabel(worktree.branch)
  if (branchLabel) {
    const key = prefix + JSON.stringify([hostId, repo.id, `branch:${branchLabel.toLowerCase()}`])
    return { key, label: branchLabel }
  }
  return undefined
}

type RepoSectionBlock = {
  header: GroupHeaderRow
  members: HostSectionRow[]
  hostId: string | undefined
  path: string
  children: RepoSectionBlock[]
}

/** Nest repositories whose path lives strictly inside another visible repo header on the same host. */
export function groupNestedProjectRepos(
  rows: HostSectionRow[],
  collapsed: ReadonlySet<string>
): HostSectionRow[] {
  const result: HostSectionRow[] = []
  let segment: (
    | { kind: 'raw'; rows: HostSectionRow[] }
    | { kind: 'repo'; block: RepoSectionBlock }
  )[] = []

  const flush = (): void => {
    const repoBlocks = segment
      .filter((entry): entry is { kind: 'repo'; block: RepoSectionBlock } => entry.kind === 'repo')
      .map((entry) => entry.block)
    const nested = new Set<RepoSectionBlock>()
    for (const child of repoBlocks) {
      let bestParent: RepoSectionBlock | undefined
      let bestLength = -1
      for (const candidate of repoBlocks) {
        if (candidate === child || candidate.hostId !== child.hostId) {
          continue
        }
        const relative = relativePathInsideRoot(
          candidate.header.repo!.path,
          child.header.repo!.path
        )
        if (!relative) {
          continue
        }
        if (candidate.path.length > bestLength) {
          bestParent = candidate
          bestLength = candidate.path.length
        }
      }
      if (bestParent) {
        bestParent.children.push(child)
        nested.add(child)
      }
    }

    const emitBlock = (block: RepoSectionBlock, depthOffset: number): void => {
      const headerDepth = (block.header.projectGroupDepth ?? 0) + depthOffset
      result.push(
        depthOffset === 0 ? block.header : { ...block.header, projectGroupDepth: headerDepth }
      )
      const collapseKey = block.header.collapseKey ?? block.header.key
      if (collapsed.has(collapseKey)) {
        return
      }
      for (const member of block.members) {
        if (depthOffset === 0) {
          result.push(member)
        } else if (member.type === 'item' || member.type === 'folder-workspace') {
          result.push({ ...member, groupDepth: member.groupDepth + depthOffset })
        } else if (member.type === 'header') {
          result.push({
            ...member,
            projectGroupDepth: (member.projectGroupDepth ?? 0) + depthOffset
          })
        } else {
          result.push(member)
        }
      }
      for (const child of block.children) {
        emitBlock(child, depthOffset + 1)
      }
    }

    for (const entry of segment) {
      if (entry.kind === 'raw') {
        result.push(...entry.rows)
      } else if (!nested.has(entry.block)) {
        emitBlock(entry.block, 0)
      }
    }
    segment = []
  }

  let activeRepo: RepoSectionBlock | null = null
  for (const row of rows) {
    if (row.type === 'host-header') {
      activeRepo = null
      flush()
      result.push(row)
      continue
    }
    if (row.type === 'header') {
      if (row.repo && !row.projectGroup && !row.repeated) {
        activeRepo = {
          header: row,
          members: [],
          hostId: row.hostId ?? row.repo.executionHostId ?? undefined,
          path: normalizeRuntimePathForComparison(row.repo.path),
          children: []
        }
        segment.push({ kind: 'repo', block: activeRepo })
      } else {
        activeRepo = null
        segment.push({ kind: 'raw', rows: [row] })
      }
      continue
    }
    if (activeRepo) {
      activeRepo.members.push(row)
    } else {
      segment.push({ kind: 'raw', rows: [row] })
    }
  }
  flush()
  return result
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
