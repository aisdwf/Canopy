import { appStoreActions } from '@/store/actions'
import type { Translate } from '@/i18n/use-translate'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'

export const contextPagePrefix = 'finch-context::'

export function openContextPage(
  worktreeId: string,
  sessionId: string,
  t: Translate,
  executionHostId?: ExecutionHostId,
  targetGroupId?: string
) {
  const host = parseExecutionHostId(executionHostId)
  void appStoreActions.openFile(
    {
      worktreeId,
      filePath: contextPagePrefix + sessionId,
      relativePath: t('myHarness.dashboard.title', 'Context insights'),
      mode: 'finch-context',
      language: 'plaintext',
      readOnly: true,
      runtimeEnvironmentId: host?.kind === 'runtime' ? host.environmentId : null,
      externalSshTargetId: host?.kind === 'ssh' ? host.targetId : undefined
    },
    { preview: false, executionHostId, targetGroupId }
  )
}
