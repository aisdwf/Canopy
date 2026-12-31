import { realpath } from 'node:fs/promises'
import type { Store } from '../persistence/loading-store/store'
import type { Repo } from '../../shared/repository/repo-types'
import type { ProjectMember } from '../../shared/project/project-types'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import {
  normalizeRuntimePathForComparison,
  relativePathInsideRoot
} from '../../shared/file-access/cross-platform-path'
import { runTaskFolderGit } from '../runtime/workspaces/task-folder/task-folder-git'
import { createLocalProjectRecord } from '../workspaces/catalog/local-project-record'
import { blockedWslGitForPath } from '../wsl/filesystem/wsl-unc-access-gate'
import { isFolderRepo } from '../../shared/repository/repo-kind'

export async function isMemberRepoRoot(path: string): Promise<boolean> {
  const output = await runTaskFolderGit(path, [
    'rev-parse',
    '--is-inside-work-tree',
    '--is-bare-repository',
    '--show-prefix'
  ]).catch(() => '')
  return output === 'true\nfalse' || output === 'false\ntrue'
}

export function registerMemberRepo(
  store: Pick<Store, 'getRepos' | 'addRepo'>,
  member: ProjectMember,
  path: string,
  addedRepos?: Repo[]
): Repo {
  const key = normalizeRuntimePathForComparison(path)
  const existing = store
    .getRepos()
    .find(
      (repo) =>
        getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID &&
        normalizeRuntimePathForComparison(repo.path) === key
    )
  if (existing) {
    return existing
  }
  const repo = createLocalProjectRecord({
    path,
    kind: 'git',
    displayName: member.displayName,
    detected: { gitRemoteIdentity: member.gitRemoteIdentity }
  })
  store.addRepo(repo)
  addedRepos?.push(repo)
  return repo
}

// Older folder imports kept their local Git members only as paths, so they never got a catalog scan.
export async function registerSavedFolderMembers(store: Store): Promise<boolean> {
  let changed = false
  const anchors = new Map(
    store
      .getRepos()
      .filter(
        (repo) => isFolderRepo(repo) && getRepoExecutionHostId(repo) === LOCAL_EXECUTION_HOST_ID
      )
      .map((repo) => [repo.id, repo])
  )
  if (!anchors.size) {
    return false
  }
  for (const project of store.getProjects()) {
    const root = project.members?.find(
      (member) =>
        member.kind === 'folder' && member.repoId && project.sourceRepoIds.includes(member.repoId)
    )
    const anchor = root?.repoId && anchors.get(root.repoId)
    if (!root || !anchor || anchor.projectHostSetupMethod !== 'imported-existing-folder') {
      continue
    }
    for (const member of project.members ?? []) {
      const path = member.sourcePath
      if (
        member.kind !== 'git' ||
        member.repoId ||
        member.sourceHostId !== LOCAL_EXECUTION_HOST_ID ||
        !path ||
        !relativePathInsideRoot(anchor.path, path)
      ) {
        continue
      }
      if (await blockedWslGitForPath(path)) {
        continue
      }
      const [rootPath, memberPath] = await Promise.all([
        realpath(anchor.path).catch(() => null),
        realpath(path).catch(() => null)
      ])
      if (!rootPath || !memberPath || !relativePathInsideRoot(rootPath, memberPath)) {
        continue
      }
      if (!(await isMemberRepoRoot(path))) {
        continue
      }
      const current = store.getProjects().find((candidate) => candidate.id === project.id)
      const saved = current?.members?.find((entry) => entry.id === member.id)
      if (
        !current?.members ||
        !current.sourceRepoIds.includes(anchor.id) ||
        !current.members.some((entry) => entry.id === root.id && entry.repoId === anchor.id) ||
        saved?.kind !== 'git' ||
        saved.repoId ||
        saved.sourceHostId !== LOCAL_EXECUTION_HOST_ID ||
        saved.sourcePath !== path
      ) {
        continue
      }
      const repo = registerMemberRepo(store, saved, path)
      store.updateProject(current.id, {
        members: current.members.map((entry) =>
          entry === saved ? { ...entry, repoId: repo.id } : entry
        )
      })
      changed = true
    }
  }
  return changed
}
