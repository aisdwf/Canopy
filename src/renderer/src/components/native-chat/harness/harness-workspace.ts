import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import { readWorktreeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { projectContext, requireProjectTarget, checkProjectWrite } from './project-scope'
import { workflowContext } from './workflow-repositories'
import { buildWorkspaceFileContext } from '@/runtime/files/workspace-file-host-routing'
import { getConnectionId } from '@/lib/workspace/ownership/connection-context'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { resolveRuntimePath } from '../../../../../shared/file-access/cross-platform-path'
import {
  availableHarnessTools,
  type HarnessRequest,
  type HarnessConfig,
  type HarnessModel
} from '../../../../../shared/harness'
import type { Repo } from '../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { ToolContext } from './harness-tools'

const limit = 12000
export const pageLength = limit - 64
export function bounded(text: string): string {
  return text.length > limit ? `${text.slice(0, limit)}\n[truncated]` : text
}

export async function readProjectInstructions(
  files: RuntimeFileOperationArgs,
  root: string,
  entries: DirEntry[]
): Promise<HarnessRequest['instructions']> {
  const entry =
    entries.find((item) => item.name === 'AGENTS.md') ??
    entries.find((item) => item.name.toLowerCase() === 'agents.md') ??
    entries.find((item) => item.name.toLowerCase() === 'agent.md')
  if (!entry || entry.isDirectory || entry.isSymlink) {
    return undefined
  }
  const file = await readWorktreeFileContent(files, resolveRuntimePath(root, entry.name))
  if (file.isBinary || !file.content.trim()) {
    return undefined
  }
  return { name: entry.name, content: bounded(file.content.trim()) }
}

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

export async function checkedPath(
  { files, root, signal }: Pick<ToolContext, 'files' | 'root' | 'signal'>,
  raw: string,
  create = false
): Promise<string> {
  const path = raw.replaceAll('\\', '/')
  const parts = path.split('/').filter((part) => part && part !== '.')
  if (
    path.startsWith('/') ||
    path.includes(':') ||
    parts.some(
      (part) =>
        part === '..' ||
        part.includes('\0') ||
        /[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)
    )
  ) {
    throw new Error('Expected a workspace-relative path')
  }
  let current = root
  for (const [i, part] of parts.entries()) {
    signal.throwIfAborted()
    const entries = await readRuntimeDirectory(files, current, { followSymlinks: false })
    const item = entries.find((entry) => entry.name === part)
    if (
      create &&
      i === parts.length - 1 &&
      entries.some((entry) => entry.name.toLowerCase() === part.toLowerCase())
    ) {
      throw new Error('File already exists. Use edit.')
    }
    if (item?.isSymlink) {
      throw new Error('Symlink access refused')
    }
    if (!item && !(create && i === parts.length - 1)) {
      throw new Error(`Path not found: ${part}`)
    }
    current = resolveRuntimePath(current, part)
  }
  return current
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
      ? await readProjectInstructions(files, root, entries)
      : undefined
  }
  return { files, enabled, context }
}
