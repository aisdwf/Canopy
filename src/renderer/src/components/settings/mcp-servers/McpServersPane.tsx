import React, { useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { botToolErrorMessage } from '@/components/bots/tools/bot-tools-client'
import type { BotToolInput } from '../../../../../shared/bot-tools'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  addMcpServer,
  readMcpServerDetails,
  type McpServerDetails,
  type McpServerView
} from '@/runtime/mcp-servers/mcp-servers-client'
import { SettingsGroup, SettingsGroupScrollRows } from '../section-layout/SettingsGroup'
import { useMcpServers, useStableMcpTarget } from './use-mcp-servers'
import { useMcpHostWorkspaces } from './use-mcp-host-workspaces'
import { summarizeMcpWorkspaces } from './mcp-server-workspace-choice'
import {
  mcpServerKeyMissing,
  mcpServerLine,
  mcpServerNeedsSignIn,
  mcpServerStatus,
  mcpServerTitle,
  mcpWorkspacesSummaryText
} from './mcp-server-words'
import { McpAddServerRow, McpServerListRow } from './McpServerRows'
import { McpServerSignInDialog, type McpSignInServer } from './McpServerSignInDialog'
import { McpServersAddDialog } from './McpServersAddDialog'
import { McpEmptyHost } from './McpEmptyHost'
import { showMcpServerChangeToast } from './mcp-server-change-toast'
import { useMountedRef } from '@/hooks/useMountedRef'

const LOCAL: RuntimeClientTarget = { kind: 'local' }

/** The server as another host adds it: the same address or command, without its saved values. */
function withoutSecrets({ server }: McpServerDetails): BotToolInput {
  return 'url' in server
    ? { name: server.name, url: server.url, transport: 'http', headers: [] }
    : { name: server.name, command: server.command, args: server.args, env: [] }
}

type CopyProgress = { done: number; total: number; fromHost: string }

export function McpServersPane({
  target: given,
  hostName,
  onOpenServer
}: {
  target: RuntimeClientTarget
  hostName: string
  /** `enterKey`: opened from the row's Enter key action, to land on Headers. */
  onOpenServer: (id: string, title: string, intent?: { enterKey: true }) => void
}): React.JSX.Element {
  const t = useTranslate()
  const target = useStableMcpTarget(given)
  const mountedRef = useMountedRef()
  const { list, problems, error, refreshing, checkingProblems, refresh } = useMcpServers(
    target,
    true
  )
  const workspaces = useMcpHostWorkspaces(target, list?.projectBoundBotHomeKeys)
  const [adding, setAdding] = useState(false)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  const [copyProgress, setCopyProgress] = useState<CopyProgress | null>(null)
  const copyingRef = useRef(false)

  if (!list) {
    return (
      <div className="space-y-3 px-1" role="status">
        {error ? (
          <>
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw />
              {t('settings.mcpServers.retry', 'Retry')}
            </Button>
          </>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>{t('settings.mcpServers.loading', 'Reading MCP servers…')}</span>
          </div>
        )}
      </div>
    )
  }

  const own = list.servers.filter((server) => !server.plugin)
  const fromPlugins = list.servers.filter((server) => server.plugin)
  const summary = (server: McpServerView): string => {
    return mcpWorkspacesSummaryText(summarizeMcpWorkspaces(server.workspaces, workspaces), t)
  }
  const row = (server: McpServerView, line: string): React.JSX.Element => {
    const title = mcpServerTitle(server.name)
    return (
      <McpServerListRow
        key={server.id}
        name={server.name}
        detail={server.detail}
        line={line}
        status={mcpServerStatus(server, problems[server.id], hostName, t)}
        summary={summary(server)}
        onOpen={() => onOpenServer(server.id, title)}
        onSignIn={
          mcpServerNeedsSignIn(server)
            ? () => setSigningIn({ id: server.id, name: server.name, detail: server.detail })
            : undefined
        }
        onEnterKey={
          mcpServerKeyMissing(server) && !server.plugin
            ? () => onOpenServer(server.id, title, { enterKey: true })
            : undefined
        }
      />
    )
  }

  const runCopyFromLocal = (localIds: readonly string[], localName: string): void => {
    if (copyingRef.current || localIds.length === 0) {
      return
    }
    copyingRef.current = true
    setCopyProgress({ done: 0, total: localIds.length, fromHost: localName })
    let copied = 0
    void (async () => {
      for (const id of localIds) {
        const details = await readMcpServerDetails(LOCAL, id)
        await addMcpServer(target, { config: withoutSecrets(details) })
        copied += 1
        if (mountedRef.current) {
          setCopyProgress({ done: copied, total: localIds.length, fromHost: localName })
        }
      }
      await showMcpServerChangeToast(
        target,
        t('settings.mcpServers.empty.copied', 'Copied {{count}} servers from {{host}}', {
          count: copied,
          host: localName,
          defaultValue_one: 'Copied {{count}} server from {{host}}'
        })
      )
    })()
      .catch((caught: unknown) => {
        const reason = botToolErrorMessage(caught)
        if (copied > 0) {
          toast.error(
            t(
              'settings.mcpServers.empty.copiedPartial',
              'Copied {{copied}} of {{total}} servers before an error: {{reason}}',
              { copied, total: localIds.length, reason }
            )
          )
        } else {
          toast.error(reason)
        }
      })
      .finally(() => {
        copyingRef.current = false
        if (mountedRef.current) {
          setCopyProgress(null)
        }
      })
  }

  const isBusyRefreshing = refreshing || checkingProblems
  const refreshButton = (
    <Button variant="ghost" size="xs" disabled={isBusyRefreshing} onClick={refresh}>
      <RefreshCw className={isBusyRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'} />
      {t('settings.mcpServers.refresh', 'Refresh')}
    </Button>
  )
  const empty = own.length === 0 && fromPlugins.length === 0
  const yoursTitle = t('settings.mcpServers.yours', 'Yours')
  const fromPluginsTitle = t('settings.mcpServers.fromPlugins', 'From plugins')

  return (
    <>
      {error ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3"
          role="alert"
        >
          <p className="min-w-0 flex-1 text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw />
            {t('settings.mcpServers.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {copyProgress ? (
        <div
          className="flex items-center gap-2 rounded-xl border border-border bg-card/50 px-4 py-3 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-4 shrink-0 animate-spin" />
          <span>
            {t(
              'settings.mcpServers.empty.copyProgress',
              'Copying servers from {{host}} ({{done}} of {{total}})… Saved keys and sign-ins aren’t copied.',
              {
                host: copyProgress.fromHost,
                done: copyProgress.done,
                total: copyProgress.total
              }
            )}
          </span>
        </div>
      ) : null}
      {empty ? (
        <McpEmptyHost
          target={target}
          hostName={hostName}
          copying={copyProgress !== null}
          refreshing={isBusyRefreshing}
          onAdd={() => setAdding(true)}
          onRefresh={refresh}
          onCopyFromLocal={runCopyFromLocal}
        />
      ) : (
        <>
          <SettingsGroup title={yoursTitle} action={refreshButton}>
            <SettingsGroupScrollRows preserveRowState rowCount={own.length} label={yoursTitle}>
              {own.map((server) => row(server, mcpServerLine(server)))}
            </SettingsGroupScrollRows>
            <McpAddServerRow
              label={t('settings.mcpServers.addServer', 'Add a server')}
              onOpen={() => setAdding(true)}
            />
          </SettingsGroup>
          {fromPlugins.length > 0 ? (
            <SettingsGroup title={fromPluginsTitle}>
              <SettingsGroupScrollRows
                preserveRowState
                rowCount={fromPlugins.length}
                label={fromPluginsTitle}
              >
                {fromPlugins.map((server) => row(server, server.plugin?.name ?? ''))}
              </SettingsGroupScrollRows>
            </SettingsGroup>
          ) : null}
        </>
      )}
      <McpServersAddDialog
        target={target}
        servers={list.servers}
        open={adding}
        onOpenChange={setAdding}
        onSignIn={setSigningIn}
        onManage={(server) => onOpenServer(server.id, mcpServerTitle(server.name))}
      />
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => setSigningIn(null)}
      />
    </>
  )
}
