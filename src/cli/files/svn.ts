import type { SvnOperation, SvnResult } from '../../shared/rpc-contract/source-control/svn-params'
import { getPresentNonBlankRepeatedStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  getRequiredWorktreeSelector,
  resolveCurrentWorktreeSelector
} from '../workspace-selection/workspace-selector'

function format(result: SvnResult): string {
  if (result.action === 'diff') {
    return result.diff
  }
  if (result.action === 'status') {
    return [
      `${result.url} r${result.revision}`,
      ...result.entries.map((entry) =>
        [entry.item, entry.props, entry.conflicted ? 'conflict' : '', entry.path]
          .filter(Boolean)
          .join('\t')
      )
    ].join('\n')
  }
  return result.output
}

function handler(action: Exclude<SvnOperation['action'], 'revert'>): CommandHandler {
  return async ({ client, flags, cwd, json }) => {
    const write = action !== 'status' && action !== 'diff'
    if (write && flags.get('yes') !== true) {
      throw new RuntimeClientError(
        'invalid_argument',
        'SVN writes require approval. Pass --yes to confirm.'
      )
    }
    let operation: SvnOperation
    if (action === 'add' || action === 'commit') {
      const paths = getPresentNonBlankRepeatedStringFlag(flags, 'file')
      if (!paths.length) {
        throw new RuntimeClientError('invalid_argument', 'Select at least one --file.')
      }
      operation =
        action === 'commit'
          ? { action, paths, message: getRequiredStringFlag(flags, 'message') }
          : { action, paths }
    } else if (action === 'diff') {
      operation = { action, path: getRequiredStringFlag(flags, 'file') }
    } else {
      operation = { action }
    }
    const worktree =
      flags.has('worktree') || client.isRemote
        ? await getRequiredWorktreeSelector(flags, 'worktree', cwd, client)
        : await resolveCurrentWorktreeSelector(cwd, client)
    const response = await client.call<SvnResult>(
      'svn.run',
      { worktree, operation, confirmed: write || undefined },
      { timeoutMs: 135000 }
    )
    printResult(response, json, format)
  }
}

export const SVN_HANDLERS = {
  'svn status': handler('status'),
  'svn diff': handler('diff'),
  'svn update': handler('update'),
  'svn add': handler('add'),
  'svn commit': handler('commit')
}
