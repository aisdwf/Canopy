import { getRepoExecutionHostId } from '../../execution-host/execution-host'
import type { Repo } from '../../repository/repo-types'
import type { ProjectGroup } from './project-group-types'
import { getProjectGroupSubtreeIds } from './project-groups'

export function projectGroupMembers(
  group: ProjectGroup,
  groups: readonly ProjectGroup[],
  repos: readonly Repo[]
) {
  const host = getRepoExecutionHostId(group)
  const ids = getProjectGroupSubtreeIds(
    groups.filter(
      (candidate) =>
        getRepoExecutionHostId(candidate) === host && candidate.createdFrom !== 'thread-home'
    ),
    group.id
  )
  return repos.filter(
    (repo) =>
      repo.projectGroupId && ids.has(repo.projectGroupId) && getRepoExecutionHostId(repo) === host
  )
}
