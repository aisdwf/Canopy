import {
  bounded,
  type FinchWorkspace,
  type HarnessEdit
} from '../../../../../shared/finch-workspace'
import { executeFinchTool } from '../../../../../shared/finch-tools'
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
import {
  HARNESS_PERMISSION_MODES,
  type HarnessPermissionMode
} from '../../../../../shared/harness-history'
import type { AgentChatPermissionMode } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-mode'

import type { ApprovalDetails } from './harness-store'
import type { HarnessCall, SessionTool, WorkflowTool } from '../../../../../shared/harness'

export { effectiveFinchPermission } from '../../../../../shared/finch-tools'
export const harnessPermissionModes =
  HARNESS_PERMISSION_MODES satisfies readonly AgentChatPermissionMode[]
export type { HarnessPermissionMode }

export type ToolContext = {
  files: RuntimeFileOperationArgs
  root: string
  enabled: SessionTool[]
  permissionMode: HarnessPermissionMode
  project?: (args: unknown, approve: ToolContext['approve']) => Promise<string>
  selectTarget?: (
    target: string,
    write: boolean
  ) => Pick<ToolContext, 'root' | 'files' | 'checkWrite'>
  checkWrite?: (path: string) => void
  workflow: (name: WorkflowTool, args: unknown, approve: ToolContext['approve']) => Promise<string>
  onSetTitle?: (title: string) => Promise<string>
  signal: AbortSignal
  approve: (description: string, details?: ApprovalDetails) => Promise<boolean>
  shell: (command: string) => Promise<string>
  onChange: (change: HarnessEdit, files: RuntimeFileOperationArgs, target?: string) => void
}

function desktopWorkspace(context: ToolContext, target?: string): FinchWorkspace {
  const { files, root, signal } = context
  return {
    root,
    list: (directory) => readRuntimeDirectory(files, directory, { followSymlinks: false }),
    read: (path) => readWorktreeFileContent(files, path),
    checkWrite: context.checkWrite,
    write: (path, content, condition, beforeWrite) =>
      writeRuntimeFile(files, path, content, undefined, condition, beforeWrite),
    onChange: (change) => context.onChange(change, files, target),
    async find(query) {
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
    },
    async grep(query, regex) {
      const result = await searchRuntimeFiles(
        files,
        {
          rootPath: root,
          query,
          useRegex: regex,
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
  }
}

export function executeTool(call: HarnessCall, context: ToolContext): Promise<string> {
  const { files, root, signal, selectTarget } = context
  return executeFinchTool(call, {
    ...context,
    workspace: desktopWorkspace(context),
    selectTarget: selectTarget
      ? (target, write) => desktopWorkspace({ ...context, ...selectTarget(target, write) }, target)
      : undefined,
    async extension(name, args, approve) {
      switch (name) {
        case 'project':
          if (!context.project) {
            throw new Error('Project unavailable')
          }
          return context.project(args, approve)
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
        case 'search_issues':
        case 'create_issue':
        case 'discuss_issue':
        case 'create_pr':
        case 'get_issue':
        case 'update_issue':
        case 'commit_and_push':
        case 'set_task_stage':
          return context.workflow(name, args, name === 'set_task_stage' ? approve : context.approve)
      }
    }
  })
}
