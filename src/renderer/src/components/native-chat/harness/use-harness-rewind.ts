import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { chatPaneKey } from '../../../../../shared/agent-session/view/chat-pane-address'
import { returnMessageToComposer } from '../session/structured/delivery/structured-agent-session-message-hand-back'
import { isLoneStructuredAgentSessionConversationCommand } from '../../../../../shared/agent-session/view/structured-agent-session-composer'
import {
  isNativeChatComposerDraftUnsaved,
  readNativeChatComposerDraft
} from '../drafts/native-chat-composer-draft-store'
import { nativeChatComposerDraftWriteSettled } from '../drafts/native-chat-composer-draft-persistence'
import { workflowHost } from '@/lib/workspace/task-workflow'
import { useAppStore } from '@/store'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { Worktree } from '../../../../../shared/worktree/types'
import type { createNativeChatRewindDialogController } from '../messages/actions/NativeChatRewindDialog'
import type { NativeChatRewindSurface } from '../messages/actions/use-native-chat-rewind-host'
import { harnessFiles } from './harness-workspace'
import type { SessionStore } from './harness-store'
import { emitHarnessSessionsChanged, syncOpenHarnessTabTitles } from './harness-session-persistence'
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
  tabExecutionHostId?: Worktree['hostId']
  revealLatest: () => void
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
    revealLatest
  } = args
  const t = useTranslate()
  return useMemo<NativeChatRewindSurface>(
    () => ({
      disabledReason:
        working || rewinding || !root || !workspace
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
          if (typeof answer === 'boolean' || !answer.confirmed) {
            return
          }
          const { historyRevision } = state
          if (!workspace || !root || !historyRevision) {
            throw new Error('Reopen Finch in the original workspace to rewind.')
          }
          const host = tabExecutionHostId ?? workflowHost(workspace)
          const verify = () => {
            const current = store.getState()
            const row = useAppStore.getState().getKnownWorktreeById(workspace.id, host)
            if (
              current.messages !== state.messages ||
              current.running ||
              current.historyRevision !== historyRevision ||
              !row ||
              workflowHost(row) !== host ||
              workspaceFileRoot(row) !== root ||
              row.instanceId !== workspace.instanceId ||
              row.runtimeOwnerEnvironmentId !== workspace.runtimeOwnerEnvironmentId
            ) {
              throw new Error('Finch session or workspace changed. Reopen before retrying.')
            }
          }
          verify()
          const api = window.api.harness
          const { token, paths } = await api.beginRewind({
            sessionId,
            historyRevision,
            workspace: root,
            worktreeId: workspace.id,
            executionHostId: host,
            index
          })
          let returned = false
          let summary: Awaited<ReturnType<typeof api.finishRewind>>
          const scope = chatPaneKey(sessionId)
          const commit = async () => {
            verify()
            if (
              isLoneStructuredAgentSessionConversationCommand(
                readNativeChatComposerDraft(scope).text
              )
            ) {
              throw new Error('Move the draft command before rewinding.')
            }
            if (paths.length !== (prompt.images?.length ?? 0)) {
              throw new Error('Image recovery failed. History kept.')
            }
            const prefix = `finch-${historyRevision}-${index}`
            const durable = returnMessageToComposer(scope, prefix, [
              { type: 'text', text: prompt.content },
              ...paths.map((path) => ({ type: 'image-ref' as const, path }))
            ])
            returned = true
            if (
              !durable ||
              !(await nativeChatComposerDraftWriteSettled(scope)) ||
              isNativeChatComposerDraftUnsaved(scope)
            ) {
              throw new Error('Draft could not be saved. Check the composer before retrying.')
            }
            const draft = readNativeChatComposerDraft(scope)
            if (
              !paths.every((_, i) =>
                draft.images.some(
                  (image) =>
                    image.id === `${prefix}-${i + 1}` && image.path && !image.unavailableName
                )
              )
            ) {
              throw new Error('Returned images changed. Move the draft before retrying.')
            }
            verify()
            return api.finishRewind(token, true)
          }
          let warning = ''
          try {
            if (answer.restoreFiles && canRestore) {
              const restored = await restoreHarnessChanges(
                changes,
                () => {
                  verify()
                  return harnessFiles(workspace, root)
                },
                (target) => {
                  const row = requireProjectTarget(workspace, target, true)
                  return harnessFiles(row, row.path)
                },
                commit
              )
              summary = restored.result
              warning = restored.warning
            } else {
              summary = await commit()
            }
          } catch (error) {
            await api.finishRewind(token, false).catch((reason) => {
              throw new Error(
                `${errorMessage(error)} · Reopen Finch to verify recovery. ${errorMessage(reason)}`
              )
            })
            if (returned) {
              throw new Error(
                `Rewind failed. Check the returned draft and history before retrying. ${errorMessage(error)}`
              )
            }
            throw error
          }
          const steps = state.steps.filter((step) => step.turn < index)
          const last = steps.findLastIndex((step) => step.status === 'ok')
          store.setState({
            historyRevision: summary?.historyRevision,
            title: summary?.title,
            titleSource: summary?.titleSource,
            steps,
            messages: state.messages.slice(0, index),
            timings: state.timings.slice(0, index),
            snapshot: last !== -1 ? requestSnapshot(steps, state.messages, last) : undefined,
            changes: state.changes.filter((change) => change.turn < index),
            epoch: state.epoch + 1,
            partial: '',
            error: warning
          })
          syncOpenHarnessTabTitles(sessionId, summary?.title ?? 'Finch')
          emitHarnessSessionsChanged()
          revealLatest()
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
      revealLatest
    ]
  )
}
