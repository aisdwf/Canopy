import { allowedAgentPermission } from './agent-launch/permissions/agent-full-access-policy'
import { getDiskBaselineSignature } from './file-write/disk-baseline-signature'
import { finchResultLimit } from './finch-turn'
import { checkedPath, type FinchWorkspace, type HarnessEdit } from './finch-workspace'
import type { HarnessCall, SessionTool, HarnessTool } from './harness'
import { HARNESS_PERMISSION_MODES, type HarnessPermissionMode } from './harness-history'
import { toolSchemas } from './harness-tools'

const pageLength = finchResultLimit - 64
export function effectiveFinchPermission(
  choice: HarnessPermissionMode,
  parent?: HarnessPermissionMode
): HarnessPermissionMode {
  const child = allowedAgentPermission(choice)
  if (!parent) {
    return child
  }
  const ceiling = allowedAgentPermission(parent)
  return HARNESS_PERMISSION_MODES.indexOf(child) > HARNESS_PERMISSION_MODES.indexOf(ceiling)
    ? ceiling
    : child
}

type Approval = (description: string) => Promise<boolean>
export type FinchToolHost = {
  workspace: FinchWorkspace
  enabled: SessionTool[]
  signal: AbortSignal
  permissionMode: HarnessPermissionMode
  approve: Approval
  shell: (command: string) => Promise<string>
  onSetTitle?: (title: string) => Promise<string>
  selectTarget?: (target: string, write: boolean) => FinchWorkspace
  extension?: (
    name: Exclude<SessionTool, HarnessTool | 'set_title'>,
    args: unknown,
    approve: Approval
  ) => Promise<string>
}

export async function executeFinchTool(call: HarnessCall, context: FinchToolHost): Promise<string> {
  const { signal } = context
  const name = context.enabled.find((tool) => tool === call.function.name)
  if (!name) {
    throw new Error('Tool disabled or unknown')
  }
  let args: unknown = JSON.parse(call.function.arguments || '{}')
  let workspace = context.workspace
  let target: string | undefined
  if (
    args &&
    typeof args === 'object' &&
    'target' in args &&
    ['ls', 'find', 'grep', 'read', 'write', 'edit'].includes(name)
  ) {
    const { target: requested, ...rest } = args
    if (
      !context.enabled.includes('project') ||
      !context.selectTarget ||
      typeof requested !== 'string' ||
      !requested
    ) {
      throw new Error('Invalid project worktree target')
    }
    target = requested
    args = rest
    workspace = context.selectTarget(target, name === 'write' || name === 'edit')
  }
  const { root } = workspace
  const approve = async (description: string): Promise<boolean> => {
    signal.throwIfAborted()
    const mode = allowedAgentPermission(context.permissionMode)
    if (mode === 'full-access' || (mode === 'auto' && (name === 'write' || name === 'edit'))) {
      return true
    }
    return context.approve(description)
  }
  signal.throwIfAborted()
  switch (name) {
    case 'ls': {
      const { path } = toolSchemas.ls.parse(args)
      const entries = await workspace.list(await checkedPath(workspace, signal, path ?? '.'))
      return (
        entries
          .map((entry) => entry.name + (entry.isSymlink ? '@' : entry.isDirectory ? '/' : ''))
          .join('\n') || '(empty directory)'
      )
    }
    case 'find': {
      const { query } = toolSchemas.find.parse(args)
      return workspace.find(query)
    }
    case 'grep': {
      const { query, regex } = toolSchemas.grep.parse(args)
      return workspace.grep(query, regex ?? false)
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
      const file = await workspace.read(await checkedPath(workspace, signal, path))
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
      const filePath = await checkedPath(workspace, signal, input.path, create)
      workspace.checkWrite?.(filePath)
      let content: string
      let undo: HarnessEdit['undo'] = null
      let expectedSignature = 'missing'
      let preview: string
      if (create) {
        content = input.content
        preview = content
      } else {
        const file = await workspace.read(filePath)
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
      if (!(await approve(`${target ? `${root}\n` : ''}${input.path}\n${preview}`))) {
        return 'User declined the change. Do not retry.'
      }
      signal.throwIfAborted()
      await checkedPath(workspace, signal, input.path, create)
      workspace.checkWrite?.(filePath)
      const result = await workspace.write(
        filePath,
        content,
        { expectedSignature, allowMissing: create, requireLosslessUtf8: true },
        () => {
          signal.throwIfAborted()
          workspace.checkWrite?.(filePath)
        }
      )
      if (!result.ok) {
        throw new Error(`Write refused: ${result.diskConflict}. Read the file before editing.`)
      }
      if (!result.unchanged) {
        workspace.onChange?.({
          path: input.path,
          filePath,
          signature: getDiskBaselineSignature(content),
          undo
        })
      }
      return (result.unchanged ? 'Unchanged: ' : 'Saved: ') + input.path
    }
    default:
      if (!context.extension) {
        throw new Error('Tool unavailable')
      }
      return context.extension(name, args, approve)
  }
}
