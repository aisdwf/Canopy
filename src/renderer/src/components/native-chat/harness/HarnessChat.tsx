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
import { NativeChatRewindContext } from '../messages/actions/native-chat-rewind-context'
import {
  createNativeChatRewindDialogController,
  NativeChatRewindDialogHost
} from '../messages/actions/NativeChatRewindDialog'
import { NativeChatComposer } from '../composer/NativeChatComposer'
import { openContextPage } from '../usage/open-context-page'
import { OpenContextInspector } from '../usage/SessionContextInspector'
import { groupContextEntries } from '../../../../../shared/native-chat/context-inspection'
import type { NativeChatComposerHandle } from '../composer/native-chat-composer-types'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../NativeChatSurface'
import { nativeChatPaneHeader } from '../pane/actions/NativeChatPaneHeader'
import { useNativeChatSurface } from '../use-native-chat-surface'
import type { NativeChatStructuredViewProps } from '../native-chat-view-types'
import { createHarnessSession, sendTurn } from './harness-session'
import { hydrateHarnessSession } from './harness-session-persistence'
import { useHarnessRewind } from './use-harness-rewind'
import { allowedAgentPermission } from '../../../../../shared/agent-launch/permissions/agent-full-access-policy'
import { readHarnessImages } from './harness-images'
import { FinchLivePhase } from './FinchLivePhase'
import { harnessTranscript, harnessOptions, harnessSettledTurns } from './harness-native-chat'

export function HarnessChat(props: NativeChatStructuredViewProps): React.JSX.Element {
  const { tabId, sessionId, isVisible, isFocusedGroup, target, agent } = props
  const t = useTranslate()
  const tab = useContext(NativeChatViewTabContext)
  const tabs = useAppStoreEntry('unifiedTabsByWorktree', tab?.worktreeId ?? '')
  const tabExecutionHostId = tabs?.find((item) => item.id === tabId)?.executionHostId
  const workspace = useWorktreeById(tab?.worktreeId ?? null, tabExecutionHostId)
  const repos = useAppStoreKey('repos')
  const root = workspaceFileRoot(workspace)
  const memory = useNativeChatViewMemory<ReturnType<typeof createHarnessSession>>(
    `harness:${sessionId}`
  )
  const [store] = useState(() => memory.saved ?? createHarnessSession())
  const { write } = memory
  useLayoutEffect(() => write(store), [write, store])
  useEffect(() => {
    void hydrateHarnessSession(sessionId, store)
  }, [sessionId, store])
  const {
    modelId,
    thinking,
    permissionMode,
    messages,
    snapshot,
    timings,
    live,
    turnStartedAt,
    hydrationFailed,
    partial,
    partialReasoning,
    running,
    approval,
    activeTool,
    error,
    rewinding,
    hydrating,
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
  const model = modelId ? config?.models.find((item) => item.id === modelId) : config?.models[0]
  const needsSelection = !model && Boolean(config?.models.length)
  const working = Boolean(running)
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const { messageListRef, revealLatest } = useNativeChatRevealLatest()
  const [dialog] = useState(createNativeChatRewindDialogController)
  const rewind = useHarnessRewind({
    sessionId,
    store,
    dialog,
    epoch,
    working,
    rewinding: Boolean(rewinding),
    root,
    workspace,
    tabExecutionHostId,
    revealLatest
  })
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
    () => harnessTranscript(sessionId, messages, partial, working, timings, partialReasoning),
    [sessionId, messages, partial, working, timings, partialReasoning]
  )
  const settledTurns = useMemo(
    () => harnessSettledTurns(sessionId, messages, timings),
    [sessionId, messages, timings]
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
        modelId || messages.length
          ? permissionMode
          : allowedAgentPermission(config?.defaultPermission ?? 'ask'),
        t
      ),
    [
      config,
      model,
      store,
      working,
      rewinding,
      modelId,
      thinking,
      permissionMode,
      messages.length,
      t
    ]
  )
  const transport: NativeChatStructuredComposerTransport = {
    ...options,
    contextUsage,
    sessionId,
    worktreeId: tab?.worktreeId,
    runtime: target.kind === 'environment' ? 'remote' : 'local',
    runtimeEnvironmentId: target.kind === 'environment' ? target.environmentId : null,
    sendBlockedReason: !model
      ? needsSelection
        ? t('myHarness.selectModel', 'Select a model')
        : t('myHarness.add', 'Add model')
      : !root
        ? t('myHarness.workspace', 'Select a workspace')
        : undefined,
    sendOut: working || Boolean(rewinding) || Boolean(hydrating),
    acceptsImages: true,
    sessionCommands: [],
    conversationCommands: [],
    capturePresentation: () => () => Boolean(composerRef.current),
    dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
    onError: (message) => store.setState({ error: message ?? '' }),
    onSubmitted: revealLatest,
    async send(text, attachments, request) {
      if (
        !workspace ||
        !root ||
        !tab ||
        !model ||
        !config ||
        (!text.trim() && !attachments.length) ||
        hydrationFailed ||
        store.getState().running ||
        store.getState().rewinding ||
        store.getState().hydrating
      ) {
        return false
      }
      const before = store.getState()
      const images = attachments.length
        ? await readHarnessImages(attachments, sessionId, target)
        : undefined
      if (
        !composerRef.current ||
        store.getState().running ||
        store.getState().rewinding ||
        before.messages !== store.getState().messages
      ) {
        return false
      }
      const admission = Promise.withResolvers<boolean>()
      const turn = sendTurn(
        sessionId,
        store,
        workspace,
        model,
        text,
        config,
        repos,
        tabExecutionHostId,
        { images, accepted: () => admission.resolve(true) }
      )
      const release = onNativeChatViewTabRelease(tab, () => store.getState().running?.abort())
      void turn.then(() => admission.resolve(false), admission.reject).finally(release)
      const accepted = await admission.promise
      if (accepted) {
        request?.onSettled?.('recorded')
      } else if (store.getState().error) {
        throw new Error(store.getState().error)
      }
      return accepted
    }
  }
  const openContext = useMemo(
    () =>
      tab
        ? () => openContextPage(tab.worktreeId, sessionId, t, tabExecutionHostId, props.groupId)
        : null,
    [tab, sessionId, t, tabExecutionHostId, props.groupId]
  )
  const stop = () => running?.abort()
  const addModel =
    config && !config.models.length ? (
      <Button variant="outline" size="sm" onClick={openModelSettings}>
        {t('myHarness.add', 'Add model')}
      </Button>
    ) : null
  return (
    <NativeChatSurface surface={surface} working={working} className="relative">
      {nativeChatPaneHeader(props, tab?.worktreeId ?? null, surface.appearance.colorScheme)}
      <NativeChatDockTranscript>
        <NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />
        {messages.length ? (
          <NativeChatRewindContext.Provider value={rewind}>
            <NativeChatMessageList
              key={epoch}
              ref={messageListRef}
              session={session}
              isVisible={isVisible}
              isWorking={working}
              settledTurns={settledTurns}
              workingStartedAt={turnStartedAt}
              expandSignal={false}
            />
          </NativeChatRewindContext.Provider>
        ) : (
          <NativeChatEmptyState
            kind={hydrating ? 'loading' : 'empty'}
            agent={agent}
            status={hydrating ? null : addModel}
          />
        )}
      </NativeChatDockTranscript>
      <NativeChatDock active={isVisible}>
        {live && !approval && live.phase !== 'text' && isVisible && (
          <div className="px-4 py-1 text-chat-foreground-faint">
            <FinchLivePhase live={live} />
          </div>
        )}
        {approval && (
          <NativeChatApprovalCard
            approval={{
              title: approval.details?.title ?? t('myHarness.approve', 'Allow this action?'),
              toolName: approval.details ? undefined : activeTool,
              description: approval.details ? approval.description : (root ?? undefined),
              detail: approval.details ? undefined : approval.description,
              options: [
                { label: t('myHarness.allow', 'Allow once'), send: 'allow' },
                { label: t('myHarness.deny', 'Deny'), send: 'deny', declines: true }
              ]
            }}
            fields={approval.details?.rows}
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
          <OpenContextInspector.Provider value={openContext}>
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
          </OpenContextInspector.Provider>
        </div>
      </NativeChatDock>
      <NativeChatRewindDialogHost controller={dialog} />
    </NativeChatSurface>
  )
}
