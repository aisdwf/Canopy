import {
  checkedPath as checkFinchPath,
  readProjectInstructions
} from '../../../../../shared/finch-workspace'
import { readWorktreeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { projectContext, requireProjectTarget, checkProjectWrite } from './project-scope'
import { workflowContext } from './workflow-repositories'
import { buildWorkspaceFileContext } from '@/runtime/files/workspace-file-host-routing'
import { getConnectionId } from '@/lib/workspace/ownership/connection-context'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import {
  availableHarnessTools,
  type HarnessConfig,
  type HarnessModel
} from '../../../../../shared/harness'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ToolContext } from './harness-tools'

export function harnessFiles(worktree: Worktree, root: string) {
  const files = buildWorkspaceFileContext(worktree.id, root, worktree.runtimeOwnerEnvironmentId)
  if (
    files.target.kind === 'local' &&
    (getConnectionId(worktree.id) === undefined ||
      (worktree.hostId && worktree.hostId !== 'local' && !files.connectionId))
  ) {
    throw new Error('Workspace host unavailable')
  }
  return files
}

export function checkedPath(
  { files, root, signal }: Pick<ToolContext, 'files' | 'root' | 'signal'>,
  raw: string,
  create = false
) {
  return checkFinchPath(
    {
      root,
      list: (directory) => readRuntimeDirectory(files, directory, { followSymlinks: false })
    },
    signal,
    raw,
    create
  )
}

export function projectFiles(
  worktree: Worktree,
  target: string,
  write: boolean
): Pick<ToolContext, 'root' | 'files' | 'checkWrite'> {
  const row = requireProjectTarget(worktree, target, write)
  return {
    root: row.path,
    files: harnessFiles(row, row.path),
    checkWrite: (path) => checkProjectWrite(worktree, path, target, row)
  }
}

export async function prepareHarnessWorkspace(
  worktree: Worktree,
  root: string,
  repos: readonly Repo[],
  model: HarnessModel,
  config: HarnessConfig,
  sessionId: string
) {
  const files = harnessFiles(worktree, root)
  const localWorkspace = files.target.kind === 'local' && !files.connectionId && !isWslUncPath(root)
  const workflow = workflowContext(worktree, repos)
  const read = availableHarnessTools(model, config.tools, { localWorkspace }).includes('read')
  const project = read ? projectContext(worktree, sessionId) : undefined
  const entries = read ? await readRuntimeDirectory(files, root, { followSymlinks: false }) : []
  const svnWorkingCopy =
    !files.connectionId &&
    !isWslUncPath(root) &&
    entries.some((entry) => entry.name === '.svn' && entry.isDirectory && !entry.isSymlink)
  const enabled = availableHarnessTools(model, config.tools, {
    localWorkspace,
    workflow,
    project,
    svnWorkingCopy
  })
  const context = {
    workflow,
    project,
    svnWorkingCopy,
    localWorkspace,
    branch: !worktree.unverified && root === worktree.path ? worktree.branch : undefined,
    instructions: enabled.includes('read')
      ? await readProjectInstructions(
          { root, read: (path) => readWorktreeFileContent(files, path) },
          entries
        )
      : undefined
  }
  return { files, enabled, context }
}
