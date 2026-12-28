import { createContext, useCallback, useMemo, useState, type ReactNode } from 'react'
import { CircleDashed } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionLiveContextUsage } from '../../../../../shared/agent-session/conversation-context/agent-session-context-usage'
import type { StructuredAgentContextUsage } from '../../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import { inspectSessionJournal } from '../../../../../shared/native-chat/context-inspection'
import { summarizeContextUsage } from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import { ContextInspector } from './ContextInspector'

export const OpenContextInspector = createContext<(() => void) | null>(null)

export function ContextDetailsButton({ onClick }: { onClick: () => void }) {
  const t = useTranslate()
  const label = t('myHarness.inspector.title', 'Context details')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick}>
          <CircleDashed />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

export function SessionContextInspector({
  children,
  rows,
  request,
  floor,
  usage,
  sessionKey,
  visible
}: {
  children: ReactNode
  rows: readonly AgentJournalRenderItem[]
  request?: AgentSessionLiveContextUsage['request']
  floor: number
  usage: StructuredAgentContextUsage | null
  sessionKey: string
  visible: boolean
}) {
  const t = useTranslate()
  const [inspecting, setInspecting] = useState<string | null>(null)
  const open = inspecting === sessionKey && visible
  if (inspecting !== null && !open) {
    setInspecting(null)
  }
  const show = useCallback(() => setInspecting(sessionKey), [sessionKey])
  const inspection = useMemo(() => {
    if (!open) {
      return null
    }
    return request ? { ...request, source: 'request' as const } : inspectSessionJournal(rows, floor)
  }, [open, request, rows, floor])
  return (
    <OpenContextInspector.Provider value={rows.length || request ? show : null}>
      {children}
      <Sheet open={open} onOpenChange={(next) => setInspecting(next ? sessionKey : null)}>
        <SheetContent className="w-full" aria-describedby={undefined}>
          <SheetHeader className="border-b">
            <SheetTitle>{t('myHarness.inspector.title', 'Context details')}</SheetTitle>
          </SheetHeader>
          <div className="scrollbar-sleek min-h-0 overflow-y-auto p-4">
            {inspection && (
              <ContextInspector
                data={{ ...inspection, usage: usage && summarizeContextUsage(usage) }}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </OpenContextInspector.Provider>
  )
}
