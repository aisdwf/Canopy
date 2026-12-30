import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { readWorktreeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import {
  deleteRuntimePath,
  renameRuntimePath,
  writeRuntimeFile
} from '@/runtime/files/mutations/runtime-file-mutation-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { normalizeRuntimePathForComparison } from '../../../../../shared/file-access/cross-platform-path'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { checkedPath } from './harness-workspace'

import type { HarnessEdit } from '../../../../../shared/finch-workspace'

export type HarnessChange = HarnessEdit & {
  turn: number
  files: RuntimeFileOperationArgs
  target?: string
}

type Restore = {
  files: RuntimeFileOperationArgs
  verify: () => void
  path: string
  filePath: string
  current: string
  previous: string | null
}

function conflict(path: string): Error {
  return new Error(
    translate(
      'myHarness.conflict',
      'Cannot rewind {{path}}. Check for external changes or unsaved edits.',
      { path }
    )
  )
}

function checkDraft(filePath: string): void {
  const key = normalizeRuntimePathForComparison(filePath)
  if (
    useAppStore
      .getState()
      .openFiles.some(
        (file) => file.isDirty && normalizeRuntimePathForComparison(file.filePath) === key
      )
  ) {
    throw conflict(filePath)
  }
}

function checkOwner(saved: RuntimeFileOperationArgs, current: RuntimeFileOperationArgs): void {
  if (
    saved.worktreeId !== current.worktreeId ||
    saved.worktreePath !== current.worktreePath ||
    saved.connectionId !== current.connectionId ||
    saved.expectedEnvironmentPairingRevision !== current.expectedEnvironmentPairingRevision ||
    saved.expectedExecutionHostId !== current.expectedExecutionHostId ||
    saved.expectedSshTargetId !== current.expectedSshTargetId ||
    saved.expectedSshConnectionGeneration !== current.expectedSshConnectionGeneration ||
    saved.expectedExternalSshTargetId !== current.expectedExternalSshTargetId ||
    saved.target.kind !== current.target.kind ||
    (saved.target.kind === 'environment' &&
      current.target.kind === 'environment' &&
      saved.target.environmentId !== current.target.environmentId)
  ) {
    throw new Error(
      translate(
        'myHarness.ownerChanged',
        'Workspace or host changed. Rewind the conversation only.'
      )
    )
  }
}

async function readText(files: RuntimeFileOperationArgs, filePath: string): Promise<string> {
  const result = await readWorktreeFileContent(files, filePath)
  if (result.readOnly || result.isBinary) {
    throw conflict(filePath)
  }
  return result.content
}

async function replace(
  files: RuntimeFileOperationArgs,
  filePath: string,
  expected: string,
  content: string
): Promise<void> {
  const result = await writeRuntimeFile(
    files,
    filePath,
    content,
    undefined,
    {
      expectedSignature: getDiskBaselineSignature(expected),
      requireLosslessUtf8: true
    },
    () => checkDraft(filePath)
  )
  if (!result.ok) {
    throw conflict(filePath)
  }
}

export async function restoreHarnessChanges<T>(
  changes: readonly HarnessChange[],
  owner: () => RuntimeFileOperationArgs,
  resolveTarget: (target: string) => RuntimeFileOperationArgs,
  commit: () => Promise<T>
): Promise<{ result: T; warning: string }> {
  function fileContext(files: RuntimeFileOperationArgs) {
    const root = files.worktreePath
    if (!root) {
      throw new Error(translate('myHarness.workspace', 'Select a workspace'))
    }
    return { files, root, signal: new AbortController().signal }
  }
  const plan = new Map<string, Restore>()
  // Validate every intermediate state, including user edits between two Finch edits.
  for (const change of changes.toReversed()) {
    const currentOwner = () => (change.target ? resolveTarget(change.target) : owner())
    const files = currentOwner()
    const verify = () => checkOwner(change.files, currentOwner())
    verify()
    const context = fileContext(files)
    const { path, filePath, undo } = change
    let entry = plan.get(filePath)
    if (!entry) {
      checkDraft(filePath)
      if ((await checkedPath(context, path)) !== filePath) {
        throw conflict(path)
      }
      const current = await readText(files, filePath)
      entry = { files, verify, path, filePath, current, previous: current }
      plan.set(filePath, entry)
    }
    const text = entry.previous
    if (text === null || getDiskBaselineSignature(text) !== change.signature) {
      throw conflict(path)
    }
    entry.previous = undo
      ? text.slice(0, undo.index) + undo.oldText + text.slice(undo.index + undo.insertedLength)
      : null
  }

  const rollback: { path: string; run: () => Promise<void> }[] = []
  const staged: {
    files: RuntimeFileOperationArgs
    backup: string
    relative: string
    content: string
  }[] = []
  let result: T
  try {
    for (const { files, verify, path, filePath, current, previous } of plan.values()) {
      verify()
      const context = fileContext(files)
      await checkedPath(context, path)
      checkDraft(filePath)
      if (previous !== null) {
        await replace(files, filePath, current, previous)
        rollback.push({
          path,
          run: async () => {
            verify()
            await checkedPath(context, path)
            await replace(files, filePath, previous, current)
          }
        })
      } else {
        // Move first so a racing change cannot be deleted under its original name.
        const relative = `${path}.finch-${createNonSecureContextUuid()}`
        const backup = await checkedPath(context, relative, true)
        checkDraft(filePath)
        await renameRuntimePath(files, filePath, backup)
        rollback.push({
          path: backup,
          run: async () => {
            verify()
            checkDraft(filePath)
            await checkedPath(context, path, true)
            await renameRuntimePath(files, backup, filePath)
          }
        })
        await checkedPath(context, relative)
        if ((await readText(files, backup)) !== current) {
          throw conflict(path)
        }
        staged.push({ files, backup, relative, content: current })
      }
    }
    result = await commit()
  } catch (error) {
    const failed: string[] = []
    for (const step of rollback.toReversed()) {
      try {
        await step.run()
      } catch {
        failed.push(step.path)
      }
    }
    if (failed.length) {
      throw new Error(
        translate(
          'myHarness.partialRestore',
          '{{error}}. Check these files after incomplete recovery: {{paths}}',
          { error: errorMessage(error), paths: failed.join(', ') }
        )
      )
    }
    throw error
  }
  const remaining: string[] = []
  for (const { files, backup, relative, content } of staged) {
    const context = fileContext(files)
    try {
      await checkedPath(context, relative)
      if ((await readText(files, backup)) !== content) {
        throw conflict(relative)
      }
      await deleteRuntimePath(files, backup, false)
    } catch {
      remaining.push(backup)
    }
  }
  const warning = remaining.length
    ? translate('myHarness.backupLeft', 'Rewound. Temporary backups remain at {{paths}}', {
        paths: remaining.join(', ')
      })
    : ''
  return { result, warning }
}
