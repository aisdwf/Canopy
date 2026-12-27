import {
  isRuntimePathAbsolute,
  isWindowsAbsolutePathLike,
  normalizeRuntimePathForComparison,
  normalizeRuntimePathSeparators,
  resolveRuntimePath
} from '../../file-access/cross-platform-path'
import type { Repo } from '../../repository/repo-types'
import { isFolderRepo } from '../../repository/repo-kind'
import { resolveWslRepoWorktreeBasePath } from '../../file-access/wsl-paths'

export function isRuntimePathAbsoluteForRepo(repoPath: string, layoutPath: string): boolean {
  const pathFlavor =
    isWindowsAbsolutePathLike(repoPath) || isWindowsAbsolutePathLike(layoutPath)
      ? 'windows'
      : 'posix'
  return isRuntimePathAbsolute(layoutPath, pathFlavor)
}

export function resolveWorkspaceLayoutPath(repoPath: string, layoutPath: string): string {
  return isRuntimePathAbsoluteForRepo(repoPath, layoutPath)
    ? normalizeRuntimePathSeparators(layoutPath)
    : resolveRuntimePath(repoPath, layoutPath)
}

/** An explicitly configured project base outranks name-based directory heuristics (#1846, #15232). */
export function resolveConfiguredWorktreeBasePaths(
  repo: Pick<Repo, 'path' | 'worktreeBasePath'> | undefined
): string[] {
  const configured = repo?.worktreeBasePath?.trim()
  if (!repo || !configured) {
    return []
  }
  const runtimeBase = resolveWslRepoWorktreeBasePath(repo.path, configured)
  return [resolveWorkspaceLayoutPath(repo.path, runtimeBase)]
}

/** A project that selects its checkout's parent already has a directory per repository. */
export function usesSiblingWorktreeLayout(
  repo: Pick<Repo, 'path' | 'worktreeBasePath' | 'kind'> | undefined,
  root = resolveConfiguredWorktreeBasePaths(repo)[0]
): boolean {
  if (!repo || !root || isFolderRepo(repo)) {
    return false
  }
  return (
    normalizeRuntimePathForComparison(root) ===
    normalizeRuntimePathForComparison(resolveRuntimePath(repo.path, '..'))
  )
}
