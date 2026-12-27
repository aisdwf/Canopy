import { dirname, join } from 'node:path'
import { errnoCodeOrUnknown } from '../../../shared/errors/errno-code'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { Repo } from '../../../shared/repository/repo-types'
import { splitWorktreeId } from '../../../shared/worktree/id'
import type { WorktreeMeta } from '../../../shared/worktree/meta-types'
import { lstat } from '../../filesystem/asar-transparent-fs'
import { areWorktreePathsEqual } from '../../git/worktrees/catalog/worktree-path-comparison'
import { findPendingWorktreeRemovalConflict } from '../removal/worktree-removal-table'

type WorktreeReservationStore = { getAllWorktreeMeta?: () => Record<string, WorktreeMeta> }

/** A category can already exist, but must never route creation through a link or another checkout. */
export async function assertWorktreeCategoryAvailable(
  store: WorktreeReservationStore | undefined,
  repo: Pick<Repo, 'path'>,
  worktreePath: string
): Promise<void> {
  const category = dirname(worktreePath)
  if (isWorktreePathReserved(store, repo, category)) {
    throw new Error(`The worktree category is reserved by another workspace: ${category}`)
  }
  try {
    const entry = await lstat(category)
    if (!entry.isDirectory() || entry.isSymbolicLink()) {
      throw new Error(`Choose a regular directory for the worktree category: ${category}`)
    }
    await lstat(join(category, '.git'))
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'ENOENT') {
      return
    }
    throw error
  }
  throw new Error(`The worktree category is already a Git checkout: ${category}`)
}

/** Paths Orca still owns after Git deleted the checkout: a removal still settling, or an archived workspace. */
export function isWorktreePathReserved(
  store: WorktreeReservationStore | undefined,
  repo: Pick<Repo, 'path'>,
  worktreePath: string
): boolean {
  if (findPendingWorktreeRemovalConflict(repo.path, { worktreePath })) {
    return true
  }
  // Any project's archive may sit in a shared workspace root; remote hosts' paths are not this disk.
  return Object.entries(store?.getAllWorktreeMeta?.() ?? {}).some(([worktreeId, meta]) => {
    if (!meta.archivedCheckout || (meta.hostId && meta.hostId !== LOCAL_EXECUTION_HOST_ID)) {
      return false
    }
    const archivedPath = splitWorktreeId(worktreeId)?.worktreePath
    return archivedPath ? areWorktreePathsEqual(archivedPath, worktreePath) : false
  })
}
