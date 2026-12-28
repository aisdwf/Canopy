import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { HarnessModel } from '../../../../../shared/harness'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { createNativeChatRewindDialogController } from '../messages/actions/NativeChatRewindDialog'
import type { NativeChatRewindSurface } from '../messages/actions/use-native-chat-rewind-host'
import { harnessFiles } from './harness-workspace'
import type { SessionStore } from './harness-store'
import { persistHarnessSession } from './harness-session-persistence'
import { requestSnapshot } from './harness-observation'
import { requireProjectTarget } from './project-scope'
import { restoreHarnessChanges } from './harness-rewind'

async function runRewind(store: SessionStore, rewind: () => Promise<void>): Promise<void> {
  store.setState({ rewinding: true })
  try {
    await rewind()
  } catch (reason) {
    store.setState({ error: errorMessage(reason) })
  } finally {
    store.setState({ rewinding: false })
  }
}

export function useHarnessRewind(args: {
  sessionId: string
  store: SessionStore
  dialog: ReturnType<typeof createNativeChatRewindDialogController>
  epoch: number
  working: boolean
  rewinding: boolean
  root: string | null
  workspace: Worktree | null
  tabExecutionHostId?: string
  model?: HarnessModel
}): NativeChatRewindSurface {
  const {
    sessionId,
    store,
    dialog,
    epoch,
    working,
    rewinding,
    root,
    workspace,
    tabExecutionHostId,
    model
  } = args
  const t = useTranslate()
  return useMemo<NativeChatRewindSurface>(
    () => ({
      disabledReason:
        working || rewinding
          ? t('components.native-chat.rewind.busy', 'Available when chat is idle')
          : null,
      async request(itemId) {
        const state = store.getState()
        const index = state.messages.findIndex(
          (message, i) => message.role === 'user' && itemId === `${sessionId}:${i}`
        )
        const prompt = state.messages[index]
        if (
          state.running ||
          state.rewinding ||
          state.epoch !== epoch ||
          prompt?.role !== 'user' ||
          !dialog.hasHost()
        ) {
          return
        }
        const changes = state.changes.filter((change) => change.turn >= index)
        const count = new Set(changes.map((change) => change.filePath)).size
        const canRestore = count > 0 && Boolean(root && workspace)
        const description =
          count === 0
            ? t(
                'myHarness.noChanges',
                'No file edits recorded by Finch since this message. Shell and workflow actions are outside rewind.'
              )
            : canRestore
              ? t(
                  'myHarness.restoreScope',
                  'Undo Finch edits and creations in {{total}} file(s). Shell, Git and Gitea actions are outside rewind. Conflicting edits stop the restore.',
                  { total: count }
                )
              : t(
                  'myHarness.ownerChanged',
                  'Workspace or host changed. Rewind the conversation only.'
                )
        await runRewind(store, async () => {
          const answer = await dialog.open(
            itemId,
            async () =>
              canRestore
                ? { canRestoreFiles: true }
                : { canRestoreFiles: false, reason: 'no-checkpoint' },
            description
          )
          if (
            typeof answer === 'boolean' ||
            !answer.confirmed ||
            store.getState().messages !== state.messages
          ) {
            return
          }
          let warning = ''
          if (answer.restoreFiles && workspace && root) {
            warning = await restoreHarnessChanges(
              changes,
              harnessFiles(workspace, root),
              (target) => {
                const row = requireProjectTarget(workspace, target, true)
                return harnessFiles(row, row.path)
              }
            )
          }
          const steps = state.steps.filter((step) => step.turn < index)
          const last = steps.findLastIndex((step) => step.status === 'ok')
          store.setState({
            steps,
            messages: state.messages.slice(0, index),
            timings: state.timings.slice(0, index),
            snapshot: last !== -1 ? requestSnapshot(steps, state.messages, last) : undefined,
            changes: state.changes.filter((change) => change.turn < index),
            epoch: state.epoch + 1,
            returnedPrompt: prompt.content,
            partial: '',
            error: warning
          })
          if (workspace) {
            persistHarnessSession({
              sessionId,
              store,
              worktree: workspace,
              executionHostId: tabExecutionHostId,
              modelName: model?.displayName || model?.model
            })
          }
        })
      }
    }),
    [
      working,
      rewinding,
      t,
      store,
      sessionId,
      epoch,
      dialog,
      root,
      workspace,
      tabExecutionHostId,
      model
    ]
  )
}
