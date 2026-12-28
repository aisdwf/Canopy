import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useStore } from 'zustand'
import { ArrowUpRight, MessagesSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { appStoreActions } from '@/store/actions'
import { useAppStoreEntry, useAppStoreKey } from '@/store/use-app-store-keys'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useTranslate } from '@/i18n/use-translate'
import {
  isValidHarnessSessionId,
  type HarnessStoredSession
} from '../../../../../shared/harness-history'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import {
  readNativeChatViewMemory,
  subscribeToNativeChatViewTab
} from '../pane/ownership/native-chat-view-memory'
import type { SessionStore } from '../harness/harness-store'
import { FinchDashboard } from './FinchDashboard'
import { useFinchLabels } from './finch-labels'
import { openContextPage, contextPagePrefix } from './open-context-page'

function LiveContext({ store, tab, compact }: { store: SessionStore; tab: Tab; compact: boolean }) {
  const t = useTranslate()
  const l = useFinchLabels()
  const steps = useStore(store, (s) => s.steps)
  const messages = useStore(store, (s) => s.messages)
  const live = useStore(store, (s) => s.live)
  const epoch = useStore(store, (s) => s.epoch)
  const action = compact ? (
    <Button
      size="xs"
      variant="ghost"
      onClick={() =>
        openContextPage(tab.worktreeId, tab.entityId, t, tab.executionHostId, tab.groupId)
      }
    >
      {l.page}
      <ArrowUpRight />
    </Button>
  ) : (
    <Button
      size="xs"
      variant="outline"
      onClick={() => appStoreActions.activateTab(tab.id, { worktreeId: tab.worktreeId })}
    >
      <MessagesSquare />
      {l.chat}
    </Button>
  )
  return (
    <FinchDashboard
      key={epoch}
      compact={compact}
      live={live}
      steps={steps}
      messages={messages}
      action={action}
    />
  )
}

function SavedContext({ sessionId, worktreeId }: { sessionId: string; worktreeId: string }) {
  const l = useFinchLabels()
  const [saved, setSaved] = useState<HarnessStoredSession | null>()
  useEffect(() => {
    if (!isValidHarnessSessionId(sessionId) || !window.api.harness?.loadSession) {
      return
    }
    let active = true
    void window.api.harness.loadSession(sessionId).then(
      (value) => {
        if (active) {
          setSaved(value?.worktreeId === worktreeId ? value : null)
        }
      },
      () => {
        if (active) {
          setSaved(null)
        }
      }
    )
    return () => {
      active = false
    }
  }, [sessionId, worktreeId])
  return saved ? (
    <FinchDashboard messages={saved.messages} steps={saved.steps ?? []} />
  ) : (
    <div className="p-4 text-xs text-muted-foreground">{l.missing}</div>
  )
}

export default function FinchContext({ page }: { page?: OpenFile }) {
  const l = useFinchLabels()
  const active = useAppStoreKey('activeWorktreeId')
  const worktreeId = page?.worktreeId ?? active
  const tabs = useAppStoreEntry('unifiedTabsByWorktree', worktreeId)
  const groupId = useAppStoreEntry('activeGroupIdByWorktree', worktreeId)
  const groups = useAppStoreEntry('groupsByWorktree', worktreeId)
  const focused = (groups?.find((group) => group.id === groupId) ?? groups?.[0])?.activeTabId
  const selected = tabs?.find((tab) => tab.id === focused)
  const path = page?.filePath ?? selected?.entityId
  const sessionId = path?.startsWith(contextPagePrefix)
    ? path.slice(contextPagePrefix.length)
    : undefined
  const chats = tabs?.filter((tab) => tab.agentSessionAgent === 'harness') ?? []
  const chat = sessionId
    ? chats.find((tab) => tab.entityId === sessionId)
    : (chats.find((tab) => tab.id === focused) ??
      chats.sort((a, b) => (b.lastFocusedAt ?? b.createdAt) - (a.lastFocusedAt ?? a.createdAt))[0])
  const tabId = chat?.id
  const subscribe = useCallback(
    (notify: () => void) => (tabId ? subscribeToNativeChatViewTab(tabId, notify) : () => {}),
    [tabId]
  )
  const store = useSyncExternalStore(subscribe, () =>
    chat
      ? readNativeChatViewMemory<SessionStore>(
          { tabId: chat.id, worktreeId: chat.worktreeId },
          `harness:${chat.entityId}`
        )
      : undefined
  )
  if (chat && store) {
    return <LiveContext key={chat.id} tab={chat} store={store} compact={!page} />
  }
  if (page && sessionId) {
    return <SavedContext key={sessionId} sessionId={sessionId} worktreeId={page.worktreeId} />
  }
  return <div className="p-4 text-xs text-muted-foreground">{l.missing}</div>
}
