import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { SvnParams } from '../../../../../shared/rpc-contract/source-control/svn-params'
import { detectSvn, runSvn } from '../../../../svn/working-copy'
import { defineMethod } from '../../core'

export const SVN_METHODS = [
  defineMethod({
    name: 'svn.run',
    permission: 'workspace',
    share: 'not-shared',
    params: SvnParams,
    handler: async ({ worktree, expectedPath, operation, confirmed }, { runtime, signal }) => {
      const row = await runtime.showManagedWorktree(worktree, undefined, { matchFolders: true })
      const directory = row.taskFolderRoot ?? row.path
      if (row.hostId !== 'local' || isWslUncPath(directory)) {
        throw new Error('请连接到工作副本所在的 Canopy 运行时。')
      }
      if (expectedPath !== undefined && expectedPath !== directory) {
        throw new Error('工作区路径已变化，请重新打开工作副本。')
      }
      const customPath = runtime.requireStore().getSettings().svnPath
      if (operation.action === 'detect') {
        return detectSvn(directory, signal, customPath)
      }
      if (operation.action !== 'status' && operation.action !== 'diff' && !confirmed) {
        throw new Error('请确认 SVN 写操作。')
      }
      return runSvn(directory, operation, signal, customPath)
    }
  })
]
