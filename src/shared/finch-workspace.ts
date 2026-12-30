import { resolveRuntimePath } from './file-access/cross-platform-path'
import type { DirEntry } from './file-listing/directory-entry'
import type {
  FileWriteDiskPrecondition,
  FileWriteResult
} from './file-write/file-write-disk-precondition'
import { finchResultLimit } from './finch-turn'
import type { HarnessRequest } from './harness'

export type HarnessEdit = {
  path: string
  filePath: string
  signature: string
  undo: { index: number; oldText: string; insertedLength: number } | null
}

export type FinchWorkspace = {
  root: string
  list: (directory: string) => Promise<DirEntry[]>
  read: (filePath: string) => Promise<{ content: string; isBinary?: boolean; readOnly?: boolean }>
  find: (query: string) => Promise<string>
  grep: (query: string, regex: boolean) => Promise<string>
  checkWrite?: (filePath: string) => void
  write: (
    filePath: string,
    content: string,
    condition: FileWriteDiskPrecondition,
    beforeWrite: () => void
  ) => Promise<FileWriteResult>
  onChange?: (edit: HarnessEdit) => void
}

export function bounded(text: string): string {
  return text.length > finchResultLimit ? `${text.slice(0, finchResultLimit)}\n[truncated]` : text
}

export async function readProjectInstructions(
  workspace: Pick<FinchWorkspace, 'root' | 'read'>,
  entries: DirEntry[]
): Promise<HarnessRequest['instructions']> {
  const entry =
    entries.find((item) => item.name === 'AGENTS.md') ??
    entries.find((item) => item.name.toLowerCase() === 'agents.md') ??
    entries.find((item) => item.name.toLowerCase() === 'agent.md')
  if (!entry || entry.isDirectory || entry.isSymlink) {
    return undefined
  }
  const file = await workspace.read(resolveRuntimePath(workspace.root, entry.name))
  if (file.isBinary || !file.content.trim()) {
    return undefined
  }
  return { name: entry.name, content: bounded(file.content.trim()) }
}

export async function checkedPath(
  { list, root }: Pick<FinchWorkspace, 'list' | 'root'>,
  signal: AbortSignal,
  raw: string,
  create = false
): Promise<string> {
  const path = raw.replaceAll('\\', '/')
  const parts = path.split('/').filter((part) => part && part !== '.')
  if (
    (create && parts.length === 0) ||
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
    const entries = await list(current)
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
