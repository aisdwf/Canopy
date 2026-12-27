import type { AppStoreGet, AppStoreSet } from '../../types'
import type { GitHubSlice } from '../github-slice-contract'
import { getRepoExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { bypassesGitHubPRRefreshFreshness } from './pr-refresh-state'
import {
  enqueueLocalGitHubPRRefresh,
  getPRRefreshRuntimeRepoTarget,
  shouldEnqueueLocalPRRefresh
} from '../repositories/repository-routing'
import { buildPRRefreshCandidate, findWorktreeReviewOwner } from './worktree-refresh'
import { hasNonGitHubReview } from '../../slices/hosted-review/refresh/visible-hosted-review-refresh-ownership'

function sameIds(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && b.every((id, index) => a[index] === id)
}

export const createRefreshRoutingActions = (
  set: AppStoreSet,
  get: AppStoreGet
): Pick<
  GitHubSlice,
  | 'enqueueGitHubPRRefresh'
  | 'reportVisibleGitHubPRRefreshCandidates'
  | 'bumpGitHubPRVisibleRefreshGeneration'
  | 'setVisibleReviewCardWorktreeIds'
  | 'setVisibleItemPageReviewWorktreeIds'
> => ({
  setVisibleReviewCardWorktreeIds: (ids) => {
    get().reviewVisibility.setState((s) => (sameIds(s.cards, ids) ? s : { cards: ids }))
  },
  setVisibleItemPageReviewWorktreeIds: (ids) => {
    set((s) =>
      sameIds(s.visibleItemPageReviewWorktreeIds, ids)
        ? s
        : { visibleItemPageReviewWorktreeIds: ids }
    )
  },
  enqueueGitHubPRRefresh: (worktreeId, reason, priority = 0, executionHostId) => {
    const state = get()
    const owner = findWorktreeReviewOwner(state, worktreeId, executionHostId)
    if (!owner) {
      return
    }
    const { worktree, repo } = owner
    const candidate = buildPRRefreshCandidate(state, worktree, undefined, repo)
    if (!candidate) {
      return
    }
    if (hasNonGitHubReview(state, worktree, candidate)) {
      return
    }
    if (getPRRefreshRuntimeRepoTarget(state, candidate)) {
      void get().fetchPRForBranch(candidate.repoPath, candidate.branch, {
        force: bypassesGitHubPRRefreshFreshness(reason),
        repoId: candidate.repoId,
        repoOwnerExecutionHostId: getRepoExecutionHostId(candidate),
        worktreeId: candidate.worktreeId,
        linkedPRNumber: candidate.linkedPRNumber ?? null,
        fallbackPRNumber: candidate.fallbackPRNumber ?? null,
        fallbackPRSource: candidate.fallbackPRSource ?? null,
        reason
      })
      return
    }
    if (!shouldEnqueueLocalPRRefresh(candidate)) {
      return
    }
    enqueueLocalGitHubPRRefresh({ candidate, reason, priority }, async () => {
      await get().fetchPRForBranch(candidate.repoPath, candidate.branch, {
        force: bypassesGitHubPRRefreshFreshness(reason),
        repoId: candidate.repoId,
        repoOwnerExecutionHostId: getRepoExecutionHostId(candidate),
        worktreeId: candidate.worktreeId,
        linkedPRNumber: candidate.linkedPRNumber ?? null,
        fallbackPRNumber: candidate.fallbackPRNumber ?? null,
        fallbackPRSource: candidate.fallbackPRSource ?? null,
        reason
      })
    })
  },

  reportVisibleGitHubPRRefreshCandidates: async (worktreeIds) => {
    get().reviewVisibility.setState((s) =>
      sameIds(s.reported, worktreeIds) ? s : { reported: worktreeIds }
    )
  },

  bumpGitHubPRVisibleRefreshGeneration: () => {
    set((s) => ({ prVisibleRefreshGeneration: s.prVisibleRefreshGeneration + 1 }))
  }
})
