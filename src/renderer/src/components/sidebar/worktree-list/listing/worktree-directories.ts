import type { Repo } from '../../../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { relativePathInsideRoot } from '../../../../../../shared/file-access/cross-platform-path'
import type { HostSectionRow } from '../../../../../../shared/sidebar-list/hosts/host-section-rows'
import type { GroupHeaderRow, WorktreeRow } from '../../../../../../shared/sidebar-list/row-types'
import { isProjectSectionGroupKey } from '../../../../../../shared/sidebar-list/sections/group-keys'
import type { ProjectGroupingModel } from '../../../../../../shared/sidebar-list/sections/project-section-grouping'
import type { Worktree } from '../../../../../../shared/worktree/types'

const prefix = 'worktree-directory:'

export function isWorktreeDirectory(key: string): boolean {
  return key.startsWith(prefix)
}

export function worktreeBranchGroups(worktree: Worktree, repo: Repo | undefined) {
  if (!repo || repo.kind === 'folder' || !worktree.branch) {
    return []
  }
  const hostId = worktree.hostId ?? getRepoExecutionHostId(repo)
  const branch = worktree.branch
  const segments = branch.replace(/^refs\/heads\//, '').split('/')
  segments.pop()
  let path = ''
  return segments.map((label) => {
    path = path ? `${path}/${label}` : label
    const key = prefix + JSON.stringify([hostId, repo.id, `branch:${path}`])
    return { key, label }
  })
}

export function folderProjectParents(model: ProjectGroupingModel | undefined): Map<string, string> {
  const parents = new Map<string, string>()
  const configured = new Set<string>()
  for (const project of model?.projects ?? []) {
    const anchor = project.members?.find(
      (member) =>
        member.kind === 'folder' && member.repoId && project.sourceRepoIds.includes(member.repoId)
    )
    if (!anchor?.repoId) {
      continue
    }
    configured.add(anchor.repoId)
    for (const member of project.members ?? []) {
      if (member.kind === 'git' && member.repoId) {
        parents.set(member.repoId, anchor.repoId)
      }
    }
  }
  // Older folder workspaces can have registered child repositories but no member list.
  const setups = model?.projectHostSetups ?? []
  const folders = setups
    .filter(
      (setup) =>
        setup.kind === 'folder' && setup.repoId && setup.path && !configured.has(setup.repoId)
    )
    .sort((a, b) => b.path.length - a.path.length)
  if (folders.length) {
    for (const setup of setups) {
      if (!setup.repoId || setup.kind === 'folder' || parents.has(setup.repoId)) {
        continue
      }
      const folder = folders.find(
        (candidate) =>
          candidate.hostId === setup.hostId && relativePathInsideRoot(candidate.path, setup.path)
      )
      if (folder) {
        parents.set(setup.repoId, folder.repoId)
      }
    }
  }
  return parents
}

type RepoSectionBlock = {
  header: GroupHeaderRow
  repo: Repo
  members: HostSectionRow[]
  children: RepoSectionBlock[]
}

export function groupNestedProjectRepos(
  rows: HostSectionRow[],
  collapsed: ReadonlySet<string>,
  model: ProjectGroupingModel
): HostSectionRow[] {
  const parents = folderProjectParents(model)
  if (!parents.size) {
    return rows
  }
  const result: HostSectionRow[] = []
  const blocks: RepoSectionBlock[] = []
  const folders = new Map<string, RepoSectionBlock>()
  function emit(block: RepoSectionBlock, indent: number): void {
    const { header, members, children } = block
    result.push(
      indent ? { ...header, projectGroupDepth: (header.projectGroupDepth ?? 0) + indent } : header
    )
    if (collapsed.has(header.collapseKey ?? header.key)) {
      return
    }
    for (const row of members) {
      result.push(
        indent && (row.type === 'item' || row.type === 'folder-workspace')
          ? { ...row, groupDepth: row.groupDepth + indent }
          : row
      )
    }
    for (const child of children) {
      emit(child, indent + 1)
    }
  }
  function flush(): void {
    const roots: RepoSectionBlock[] = []
    for (const block of blocks) {
      const repo = block.repo
      const parentId = parents.get(repo.id)
      const parent = parentId && repo.kind !== 'folder' ? folders.get(parentId) : undefined
      if (parent && getRepoExecutionHostId(parent.repo) === getRepoExecutionHostId(repo)) {
        parent.children.push(block)
      } else {
        roots.push(block)
      }
    }
    for (const root of roots) {
      emit(root, 0)
    }
    blocks.length = 0
    folders.clear()
  }
  for (const row of rows) {
    if (row.type === 'header' && row.repo && !row.projectGroup) {
      const block: RepoSectionBlock = { header: row, repo: row.repo, members: [], children: [] }
      blocks.push(block)
      if (row.repo.kind === 'folder') {
        folders.set(row.repo.id, block)
      }
    } else if (row.type === 'host-header' || row.type === 'header') {
      flush()
      result.push(row)
    } else if (blocks.length) {
      blocks.at(-1)?.members.push(row)
    } else {
      result.push(row)
    }
  }
  flush()
  return result
}

type BranchGroup = {
  header: GroupHeaderRow
  members: HostSectionRow[]
  children: Map<string, BranchGroup>
}

export function groupWorktreeDirectories(
  rows: HostSectionRow[],
  repoMap: ReadonlyMap<string, Repo>,
  collapsed: ReadonlySet<string>
): HostSectionRow[] {
  const result: HostSectionRow[] = []
  const groups = new Map<string, BranchGroup>()
  let current = result
  let depth = 0

  function emit(branches: Map<string, BranchGroup>): void {
    for (const { header, members, children } of branches.values()) {
      result.push(header)
      if (!collapsed.has(header.key)) {
        for (const member of members) {
          result.push(member)
        }
        emit(children)
      }
    }
  }

  function startFamily(row: WorktreeRow): void {
    if (!isProjectSectionGroupKey(row.sectionKey)) {
      return
    }
    const repo = row.repo ?? repoMap.get(row.worktree.repoId)
    let level = groups
    for (const directory of worktreeBranchGroups(row.worktree, repo)) {
      depth++
      let group = level.get(directory.key)
      if (!group) {
        group = {
          header: {
            type: 'header',
            ...directory,
            icon: { kind: 'project' },
            projectGroupDepth: row.groupDepth + depth,
            count: 0
          },
          members: [],
          children: new Map()
        }
        level.set(directory.key, group)
      }
      group.header.count++
      current = group.members
      level = group.children
    }
  }

  for (const row of rows) {
    if (row.type === 'header' || row.type === 'host-header') {
      emit(groups)
      groups.clear()
      current = result
      depth = 0
    }
    if (row.type !== 'item' && row.type !== 'folder-workspace') {
      result.push(row)
      continue
    }
    // Keep explicit workspace lineage together under the root's branch.
    if (row.depth === 0) {
      current = result
      depth = 0
      if (row.type === 'item') {
        startFamily(row)
      }
    }
    current.push(depth ? { ...row, groupDepth: row.groupDepth + depth } : row)
  }
  emit(groups)
  return result
}
