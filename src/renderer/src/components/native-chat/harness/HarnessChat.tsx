import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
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
import { NativeChatComposer } from '../composer/NativeChatComposer'
import type { NativeChatComposerHandle } from '../composer/native-chat-composer-types'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../NativeChatSurface'
import { useNativeChatSurface } from '../use-native-chat-surface'
import type { NativeChatStructuredViewProps } from '../native-chat-view-types'
import { createHarnessSession, sendTurn } from './harness-session'
import { harnessTranscript, harnessOptions } from './harness-native-chat'

function openModels(): void {
  appStoreActions.openSettingsTarget({ pane: 'chat', repoId: null, sectionId: 'harness' })
  appStoreActions.openSettingsPage()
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
  const { modelId, messages, partial, running, approval, activeTool, error } = useStore(store)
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
    menu: { actions: props.contextMenuActions }
  })
  const session = useMemo(
    () => harnessTranscript(sessionId, messages, partial, working),
    [sessionId, messages, partial, working]
  )
  const options = useMemo(
    () => harnessOptions(config, model, store, working, t('myHarness.modelId', 'Model ID')),
    [config, model, store, working, t]
  )
  const transport: NativeChatStructuredComposerTransport = {
    ...options,
    sessionId,
    worktreeId: tab?.worktreeId,
    runtime: target.kind === 'environment' ? 'remote' : 'local',
    runtimeEnvironmentId: target.kind === 'environment' ? target.environmentId : null,
    sendBlockedReason: !model
      ? t('myHarness.add', 'Add model')
      : !root
        ? t('myHarness.workspace', 'Select a workspace')
        : undefined,
    sendOut: working,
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
        store.getState().running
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
      <Button variant="outline" size="sm" onClick={openModels}>
        {t('myHarness.add', 'Add model')}
      </Button>
    ) : null
  return (
    <NativeChatSurface surface={surface} working={working} className="relative">
      <NativeChatDockTranscript>
        <NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />
        {messages.length ? (
          <NativeChatMessageList
            ref={messageListRef}
            session={session}
            isVisible={isVisible}
            isWorking={working && !approval}
            expandSignal={false}
          />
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
        </div>
      </NativeChatDock>
    </NativeChatSurface>
  )
}
