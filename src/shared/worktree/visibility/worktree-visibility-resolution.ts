import {
  hasCompletedInitialExternalWorktreeImportPrompt,
  isExplicitlyImportedExternalWorktreePath,
  isExternalWorktreeDiscoverySuppressed
} from './external-worktree-inbox'
import { relativePathInsideRoot } from '../../file-access/cross-platform-path'
import { resolveConfiguredWorktreeBasePaths } from '../paths/configured-worktree-base-path'
import {
  effectiveAgentWorktreeVisibility,
  effectiveExternalWorktreeVisibility,
  getExternalWorktreeParentPath
} from './external-worktree-visibility'
import {
  effectiveWorktreeSourceVisibility,
  type WorktreeVisibilitySourceMatcher
} from './visibility-sources'
import type { GlobalSettings } from '../../settings/global-settings-types'
import type { Repo } from '../../repository/repo-types'
import type { Worktree, WorktreeOwnership } from '../types'

export function shouldShowWorktree(args: {
  worktree: Pick<Worktree, 'path'>
  ownership: WorktreeOwnership
  repo: Pick<
    Repo,
    | 'externalWorktreeVisibility'
    | 'externalWorktreeVisibilityPromptDismissedAt'
    | 'externalWorktreeDiscoverySuppressedAt'
    | 'worktreeBasePath'
    | 'agentWorktreeVisibility'
    | 'customWorktreeVisibilitySources'
    | 'worktreeVisibilitySourcePreferences'
    | 'forgottenWorktreePaths'
  > & { path?: string }
  isLegacyRepoForVisibility: boolean
  isSelectedCheckout: boolean
  visibilityDefaults?: GlobalSettings['worktreeVisibilityDefaults']
  importedExternalWorktreePaths?: readonly string[] | undefined
  visibilitySource?: ReturnType<WorktreeVisibilitySourceMatcher>
}): boolean {
  if (args.isSelectedCheckout || args.ownership === 'orca-managed') {
    return true
  }
  if (
    isExplicitlyImportedExternalWorktreePath(args.worktree.path, {
      importedExternalWorktreePaths: args.importedExternalWorktreePaths
    })
  ) {
    return true
  }
  // Removed from Orca with its files kept: an import or a re-create brings it back.
  if (
    isExplicitlyImportedExternalWorktreePath(args.worktree.path, {
      importedExternalWorktreePaths: args.repo.forgottenWorktreePaths
    })
  ) {
    return false
  }
  if (args.visibilitySource) {
    return (
      effectiveWorktreeSourceVisibility(
        args.repo,
        args.visibilitySource,
        args.visibilityDefaults
      ) === 'show'
    )
  }
  if (args.ownership === 'agent-scratch') {
    return effectiveAgentWorktreeVisibility(args.repo) === 'show'
  }
  const repo = args.repo
  if (
    repo.path &&
    !repo.externalWorktreeVisibility &&
    !hasCompletedInitialExternalWorktreeImportPrompt(repo) &&
    !isExternalWorktreeDiscoverySuppressed(repo)
  ) {
    // Git already established membership. A branch directory can be several levels below main's parent.
    const parent = getExternalWorktreeParentPath(repo.path)
    const projectRoot = getExternalWorktreeParentPath(parent) === parent ? repo.path : parent
    if (
      relativePathInsideRoot(projectRoot, args.worktree.path) ||
      resolveConfiguredWorktreeBasePaths({
        path: repo.path,
        worktreeBasePath: repo.worktreeBasePath
      }).some((root) => relativePathInsideRoot(root, args.worktree.path))
    ) {
      return true
    }
  }
  if (args.ownership === 'unknown-legacy' && args.isLegacyRepoForVisibility) {
    return true
  }
  return (
    effectiveExternalWorktreeVisibility(
      args.repo,
      args.isLegacyRepoForVisibility,
      args.visibilityDefaults
    ) === 'show'
  )
}
