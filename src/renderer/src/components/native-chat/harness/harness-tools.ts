import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import { SvnOperation } from '../../../../../shared/rpc-contract/source-control/svn-params'
import { callSvn } from '@/runtime/source-control/runtime-svn'
import { captureRuntimeTargetPairing } from '@/runtime/rpc/environment-revisions/runtime-target-pairing'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { readWorktreeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { writeRuntimeFile } from '@/runtime/files/mutations/runtime-file-mutation-client'
import {
  searchRuntimeFiles,
  listRuntimeFiles,
  searchRuntimeFilePaths
} from '@/runtime/files/search/runtime-file-search-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { resolveRuntimePath } from '../../../../../shared/file-access/cross-platform-path'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { toolSchemas } from '../../../../../shared/harness-tools'
import { allowedAgentPermission } from '../../../../../shared/agent-launch/permissions/agent-full-access-policy'
import {
  HARNESS_PERMISSION_MODES,
  type HarnessPermissionMode
} from '../../../../../shared/harness-history'
import type { AgentChatPermissionMode } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { HarnessEdit } from './harness-rewind'
import type {
  HarnessCall,
  HarnessRequest,
  SessionTool,
  WorkflowTool
} from '../../../../../shared/harness'

const limit = 12000
const pageLength = limit - 64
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

export const harnessPermissionModes =
  HARNESS_PERMISSION_MODES satisfies readonly AgentChatPermissionMode[]
export type { HarnessPermissionMode }

export type ToolContext = {
  files: RuntimeFileOperationArgs
  root: string
  enabled: SessionTool[]
  permissionMode: HarnessPermissionMode
  workflow: (name: WorkflowTool, args: unknown, approve: ToolContext['approve']) => Promise<string>
  onSetTitle?: (title: string) => Promise<string>
  signal: AbortSignal
  approve: (description: string) => Promise<boolean>
  shell: (command: string) => Promise<string>
  onChange: (change: HarnessEdit) => void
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

export async function executeTool(call: HarnessCall, context: ToolContext): Promise<string> {
  const { files, root, signal } = context
  const name = context.enabled.find((tool) => tool === call.function.name)
  if (!name) {
    throw new Error('Tool disabled or unknown')
  }
  const approve = async (description: string): Promise<boolean> => {
    signal.throwIfAborted()
    const mode = allowedAgentPermission(context.permissionMode)
    if (mode === 'full-access' || (mode === 'auto' && (name === 'write' || name === 'edit'))) {
      return true
    }
    return context.approve(description)
  }
  const args: unknown = JSON.parse(call.function.arguments || '{}')
  signal.throwIfAborted()
  switch (name) {
    case 'svn': {
      if (!files.worktreeId || files.connectionId || !context.enabled.includes('read')) {
        throw new Error('SVN 工作区不可用')
      }
      const operation = SvnOperation.parse(args)
      const { target } = captureRuntimeTargetPairing(files.target)
      const write = operation.action !== 'status' && operation.action !== 'diff'
      if (write) {
        if (!context.enabled.includes('write')) {
          throw new Error('未启用写入权限')
        }
        if (
          !(await context.approve(['SVN', root, JSON.stringify(operation, null, 2)].join('\n')))
        ) {
          return '用户已拒绝，请停止操作。'
        }
      }
      signal.throwIfAborted()
      return bounded(
        JSON.stringify(
          await callSvn(target, files.worktreeId, root, operation, write || undefined, signal)
        )
      )
    }
    case 'get_issue':
    case 'update_issue':
    case 'prepare_pr':
    case 'set_task_stage':
      return context.workflow(name, args, approve)
    case 'ls': {
      const { path } = toolSchemas.ls.parse(args)
      const entries = await readRuntimeDirectory(files, await checkedPath(context, path ?? '.'), {
        followSymlinks: false
      })
      return (
        entries
          .map((entry) => entry.name + (entry.isSymlink ? '@' : entry.isDirectory ? '/' : ''))
          .join('\n') || '(empty directory)'
      )
    }
    case 'find': {
      const { query } = toolSchemas.find.parse(args)
      const options = { followSymlinks: false, signal }
      if (files.connectionId || files.target.kind === 'environment') {
        const result = await searchRuntimeFilePaths(files, { ...options, query, limit: 100 })
        return (result.files.join('\n') || 'No matches') + (result.truncated ? '\n[truncated]' : '')
      }
      const paths = await listRuntimeFiles(files, {
        ...options,
        rootPath: root,
        nameFilter: query,
        maxResults: 101
      })
      return (
        (paths.slice(0, 100).join('\n') || 'No matches') +
        (paths.length > 100 ? '\n[truncated]' : '')
      )
    }
    case 'grep': {
      const { query, regex } = toolSchemas.grep.parse(args)
      const result = await searchRuntimeFiles(
        files,
        {
          rootPath: root,
          query,
          useRegex: regex ?? false,
          maxResults: 100,
          searchLane: 'navigation'
        },
        signal
      )
      const lines = result.files.flatMap((file) =>
        file.matches.map((match) => `${file.relativePath}:${match.line}: ${match.lineContent}`)
      )
      return (lines.join('\n') || 'No matches') + (result.truncated ? '\n[truncated]' : '')
    }
    case 'set_title': {
      const { title } = toolSchemas.set_title.parse(args)
      if (!context.onSetTitle) {
        throw new Error('Title updates are unavailable')
      }
      return context.onSetTitle(title)
    }
    case 'shell': {
      const { command } = toolSchemas.shell.parse(args)
      const approveCommand =
        context.enabled.includes('svn') || /\bsvn\b/i.test(command) ? context.approve : approve
      if (!(await approveCommand(command))) {
        return 'User declined the command. Do not retry.'
      }
      signal.throwIfAborted()
      return context.shell(command)
    }
    case 'read': {
      const { path, offset = 0 } = toolSchemas.read.parse(args)
      const file = await readWorktreeFileContent(files, await checkedPath(context, path))
      if (file.isBinary) {
        throw new Error('Binary file')
      }
      const content = file.content.slice(offset, offset + pageLength)
      return (
        content +
        (offset + pageLength < file.content.length
          ? `\n[continue at offset ${offset + pageLength}]`
          : '')
      )
    }
    case 'write':
    case 'edit': {
      const input = toolSchemas[name].parse(args)
      const create = 'content' in input
      const filePath = await checkedPath(context, input.path, create)
      let content: string
      let undo: HarnessEdit['undo'] = null
      let expectedSignature = 'missing'
      let preview: string
      if (create) {
        content = input.content
        preview = content
      } else {
        const file = await readWorktreeFileContent(files, filePath)
        if (file.isBinary || file.readOnly) {
          throw new Error('Expected an editable text file')
        }
        const crlf = file.content.includes('\r\n')
        const normalize = (text: string) => (crlf ? text.replace(/\r?\n/g, '\r\n') : text)
        const oldText = normalize(input.oldText)
        const newText = normalize(input.newText)
        const index = file.content.indexOf(oldText)
        if (index === -1 || index !== file.content.lastIndexOf(oldText)) {
          throw new Error('oldText must match exactly once')
        }
        content =
          file.content.slice(0, index) + newText + file.content.slice(index + oldText.length)
        undo = { index, oldText, insertedLength: newText.length }
        expectedSignature = getDiskBaselineSignature(file.content)
        preview = `- ${oldText.replaceAll('\n', '\n- ')}\n+ ${newText.replaceAll('\n', '\n+ ')}`
      }
      if (!(await approve(`${input.path}\n${preview}`))) {
        return 'User declined the change. Do not retry.'
      }
      signal.throwIfAborted()
      await checkedPath(context, input.path, create)
      const result = await writeRuntimeFile(
        files,
        filePath,
        content,
        undefined,
        { expectedSignature, allowMissing: create, requireLosslessUtf8: true },
        () => signal.throwIfAborted()
      )
      if (!result.ok) {
        throw new Error(`Write refused: ${result.diskConflict}. Read the file before editing.`)
      }
      if (!result.unchanged) {
        context.onChange({
          path: input.path,
          filePath,
          signature: getDiskBaselineSignature(content),
          undo
        })
      }
      return (result.unchanged ? 'Unchanged: ' : 'Saved: ') + input.path
    }
  }
}
