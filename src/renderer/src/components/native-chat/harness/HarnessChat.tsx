import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { useTranslate } from '@/i18n/use-translate'
import { openModelSettings } from '@/components/settings/navigation/open-model-settings'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import { useAppStoreEntry, useAppStoreKey } from '@/store/use-app-store-keys'
import { workspaceFileRoot } from '@/lib/files/search/workspace-file-root'
import { Button } from '@/components/ui/button'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { HarnessConfig } from '../../../../../shared/harness'
import { errorMessage } from '../../../../../shared/errors/error-message'
import { NativeChatDock, NativeChatDockTranscript } from '../pane/dock/NativeChatDock'
import {
  NativeChatViewTabContext,
  onNativeChatViewTabRelease,
  useNativeChatViewMemory
} from '../pane/ownership/native-chat-view-memory'
import { NativeChatMarkdownImageOwnerContext } from '../media/images/native-chat-markdown-image-owner'
import { NativeChatMessageList } from '../NativeChatMessageList'
import { NativeChatEmptyState } from '../host-access/NativeChatEmptyState'
import { NativeChatApprovalCard } from '../prompts/NativeChatApprovalCard'
import { useNativeChatRevealLatest } from '../messages/actions/use-native-chat-reveal-latest'
import { returnMessageToComposer } from '../session/structured/delivery/structured-agent-session-message-hand-back'
import { NativeChatRewindContext } from '../messages/actions/native-chat-rewind-context'
import {
  createNativeChatRewindDialogController,
  NativeChatRewindDialogHost
} from '../messages/actions/NativeChatRewindDialog'
import type { NativeChatRewindSurface } from '../messages/actions/use-native-chat-rewind-host'
import { NativeChatComposer } from '../composer/NativeChatComposer'
import { SessionContextInspector } from '../usage/SessionContextInspector'
import { groupContextEntries } from '../../../../../shared/native-chat/context-inspection'
import type { NativeChatComposerHandle } from '../composer/native-chat-composer-types'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../NativeChatSurface'
import { useNativeChatSurface } from '../use-native-chat-surface'
import type { NativeChatStructuredViewProps } from '../native-chat-view-types'
import { createHarnessSession, harnessFiles, sendTurn, type SessionStore } from './harness-session'
import { restoreHarnessChanges } from './harness-rewind'
import { harnessTranscript, harnessOptions } from './harness-native-chat'

const emptyRequest = { entries: [] }
const emptyJournal = [] as const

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

export function HarnessChat(props: NativeChatStructuredViewProps): React.JSX.Element {
  const { tabId, sessionId, isVisible, isFocusedGroup, target, agent } = props
  const t = useTranslate()
  const tab = useContext(NativeChatViewTabContext)
  const tabs = useAppStoreEntry('unifiedTabsByWorktree', tab?.worktreeId ?? '')
  const workspace = useWorktreeById(
    tab?.worktreeId ?? null,
    tabs?.find((item) => item.id === tabId)?.executionHostId
  )
  const repos = useAppStoreKey('repos')
  const root = workspaceFileRoot(workspace)
  const memory = useNativeChatViewMemory<ReturnType<typeof createHarnessSession>>(
    `harness:${sessionId}`
  )
  const [store] = useState(() => memory.saved ?? createHarnessSession())
  const { write } = memory
  useLayoutEffect(() => write(store), [write, store])
  const {
    modelId,
    thinking,
    permissionMode,
    messages,
    snapshot,
    timings,
    partial,
    running,
    approval,
    activeTool,
    error,
    rewinding,
    returnedPrompt,
    epoch
  } = useStore(store)
  const settingsOpen = useAppStoreKey('activeView') === 'settings'
  const [config, setConfig] = useState<HarnessConfig>()
  useEffect(() => {
    if (!isVisible || settingsOpen) {
      return
    }
    let active = true
    function refresh(): void {
      void window.api.harness.load().then(
        (value) => {
          if (active) {
            setConfig(value)
          }
        },
        (reason) => {
          if (active) {
            store.setState({ error: errorMessage(reason) })
          }
        }
      )
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
    }
  }, [isVisible, settingsOpen, store])
  const model = config?.models.find((item) => item.id === modelId) ?? config?.models[0]
  const working = Boolean(running)
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const { messageListRef, revealLatest } = useNativeChatRevealLatest()
  const [dialog] = useState(createNativeChatRewindDialogController)
  const rewind = useMemo<NativeChatRewindSurface>(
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
            warning = await restoreHarnessChanges(changes, harnessFiles(workspace, root))
          }
          store.setState({
            messages: state.messages.slice(0, index),
            timings: state.timings.slice(0, index),
            snapshot: undefined,
            changes: state.changes.filter((change) => change.turn < index),
            epoch: state.epoch + 1,
            returnedPrompt: prompt.content,
            partial: '',
            error: warning
          })
        })
      }
    }),
    [working, rewinding, t, store, sessionId, epoch, dialog, root, workspace]
  )
  useLayoutEffect(() => {
    if (
      returnedPrompt &&
      isVisible &&
      !rewinding &&
      composerRef.current?.acceptsText() &&
      store.getState().returnedPrompt === returnedPrompt
    ) {
      returnMessageToComposer(chatPaneKey(sessionId), `rewound-${epoch}`, [
        { type: 'text', text: returnedPrompt }
      ])
      if (isFocusedGroup) {
        composerRef.current.focus({ caretAtEnd: true })
      }
      store.setState({ returnedPrompt: undefined })
      revealLatest()
    }
  }, [returnedPrompt, isVisible, isFocusedGroup, rewinding, store, revealLatest, sessionId, epoch])
  const imageOwner = useContext(NativeChatMarkdownImageOwnerContext)
  const surface = useNativeChatSurface({
    tabId,
    sessionId,
    isVisible,
    isFocusedGroup,
    composerRef,
    transcriptRef: messageListRef,
    fileLinkContext: imageOwner?.fileLinkContext ?? null,
    composerReady: !approval,
    conversationShown: messages.length > 0,
    menu: { actions: props.contextMenuActions, rewind }
  })
  const session = useMemo(
    () => harnessTranscript(sessionId, messages, partial, working, timings),
    [sessionId, messages, partial, working, timings]
  )
  const request = model?.id === modelId ? snapshot : undefined
  const windowTokens = model?.contextWindow ?? request?.windowTokens
  const contextUsage = useMemo(() => {
    if (!request || !windowTokens) {
      return null
    }
    const usedTokens = request.inputTokens ?? groupContextEntries(request.entries).total
    return {
      usedTokens,
      windowTokens,
      percentage: Math.round((usedTokens / windowTokens) * 1000) / 10,
      estimated: request.inputTokens == null,
      categories: []
    }
  }, [request, windowTokens])
  const options = useMemo(
    () =>
      harnessOptions(
        config,
        model,
        store,
        working || Boolean(rewinding),
        modelId === model?.id ? thinking : undefined,
        modelId === model?.id ? permissionMode : 'ask',
        t
      ),
    [config, model, store, working, rewinding, modelId, thinking, permissionMode, t]
  )
  const transport: NativeChatStructuredComposerTransport = {
    ...options,
    contextUsage,
    sessionId,
    worktreeId: tab?.worktreeId,
    runtime: target.kind === 'environment' ? 'remote' : 'local',
    runtimeEnvironmentId: target.kind === 'environment' ? target.environmentId : null,
    sendBlockedReason: !model
      ? t('myHarness.add', 'Add model')
      : !root
        ? t('myHarness.workspace', 'Select a workspace')
        : undefined,
    sendOut: working || Boolean(rewinding),
    acceptsImages: false,
    sessionCommands: [],
    conversationCommands: [],
    capturePresentation: () => () => Boolean(composerRef.current),
    dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
    onError: (message) => store.setState({ error: message ?? '' }),
    onSubmitted: revealLatest,
    send(text, attachments) {
      if (
        !workspace ||
        !root ||
        !tab ||
        !model ||
        !config ||
        !text.trim() ||
        attachments.length ||
        store.getState().running ||
        store.getState().rewinding
      ) {
        return false
      }
      const turn = sendTurn(store, workspace, model, text, config.revision, repos)
      const release = onNativeChatViewTabRelease(tab, () => store.getState().running?.abort())
      void turn.finally(release)
      return true
    }
  }
  const stop = () => running?.abort()
  const addModel =
    config && !model ? (
      <Button variant="outline" size="sm" onClick={openModelSettings}>
        {t('myHarness.add', 'Add model')}
      </Button>
    ) : null
  return (
    <NativeChatSurface surface={surface} working={working} className="relative">
      <NativeChatDockTranscript>
        <NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />
        {messages.length ? (
          <NativeChatRewindContext.Provider value={rewind}>
            <NativeChatMessageList
              key={epoch}
              ref={messageListRef}
              session={session}
              isVisible={isVisible}
              isWorking={working && !approval}
              expandSignal={false}
            />
          </NativeChatRewindContext.Provider>
        ) : (
          <NativeChatEmptyState kind="empty" agent={agent} status={addModel} />
        )}
      </NativeChatDockTranscript>
      <NativeChatDock active={isVisible}>
        {approval && (
          <NativeChatApprovalCard
            approval={{
              title: t('myHarness.approve', 'Allow this action?'),
              toolName: activeTool,
              description: root ?? undefined,
              detail: approval.description,
              options: [
                { label: t('myHarness.allow', 'Allow once'), send: 'allow' },
                { label: t('myHarness.deny', 'Deny'), send: 'deny', declines: true }
              ]
            }}
            onChoose={(choice) => approval.answer(choice === 'allow')}
            onCancel={stop}
            shouldFocus={isVisible && isFocusedGroup}
          />
        )}
        <div
          data-native-chat-dock-contents
          data-native-chat-composer-dock-sibling=""
          hidden={Boolean(approval)}
          className="contents"
        >
          <SessionContextInspector
            sessionKey={JSON.stringify([sessionId, epoch, model?.id])}
            visible={isVisible && !approval}
            rows={emptyJournal}
            floor={0}
            usage={contextUsage}
            request={request ?? emptyRequest}
          >
            <NativeChatComposer
              ref={approval ? undefined : composerRef}
              inputOwnedByCard={Boolean(approval)}
              terminalTabId={tabId}
              paneKey={chatPaneKey(sessionId)}
              targetPtyId={null}
              agent={agent}
              structuredTransport={transport}
              isWorking={working}
              onStop={stop}
              notices={
                error
                  ? [
                      {
                        key: 'harness',
                        kind: 'error',
                        text: error === 'stopped' ? t('myHarness.stopped', 'Stopped') : error,
                        onDismiss: () => store.setState({ error: '' })
                      }
                    ]
                  : []
              }
              recallSource={{ messages: session.messages, commands: [] }}
            />
          </SessionContextInspector>
        </div>
      </NativeChatDock>
      <NativeChatRewindDialogHost controller={dialog} />
    </NativeChatSurface>
  )
}
