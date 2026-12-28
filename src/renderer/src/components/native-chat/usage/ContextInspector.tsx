import { getIntlLocale } from '@/i18n/i18n'
import { useMemo, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { ContextEntry } from '../../../../../shared/agent-session/conversation-context/agent-session-context-usage'
import {
  groupContextEntries,
  inferenceMetrics,
  type ContextInspection
} from '../../../../../shared/native-chat/context-inspection'
import {
  contextUsageRingReadout,
  formatContextTokenCount
} from '../../../../../shared/native-chat/native-chat-context-usage-summary'

export function categoryNames(t: Translate): Record<ContextEntry['kind'], string> {
  return {
    system: t('myHarness.inspector.system', 'System'),
    instructions: t('myHarness.inspector.instructions', 'Project instructions'),
    skill: t('components.native-chat.contextUsage.categories.skills', 'Skills'),
    schema: t('myHarness.inspector.schema', 'Tool definitions'),
    user: t('myHarness.inspector.user', 'User messages'),
    assistant: t('myHarness.inspector.assistant', 'Assistant messages'),
    call: t('myHarness.inspector.call', 'Tool calls'),
    result: t('myHarness.inspector.result', 'Tool results'),
    attachment: t('myHarness.inspector.attachment', 'Attachments')
  }
}

function ModelReadout({ data }: { data: ContextInspection }) {
  const t = useTranslate()
  const { speed, cache } = inferenceMetrics(data)
  const { usage } = data
  const context = usage ? contextUsageRingReadout(usage) : null
  const metrics = [
    [
      t('myHarness.context', 'Context usage'),
      usage
        ? `${usage.estimated ? '≈' : ''}${usage.percentage}%`
        : data.inputTokens != null
          ? `${formatContextTokenCount(data.inputTokens)} ${t('myHarness.tokenUnit', 'tokens')}`
          : '—'
    ],
    [t('myHarness.speed', 'Generation speed'), speed === null ? '—' : `${speed.toFixed(1)} TPS`],
    [t('myHarness.cache', 'Cache hit rate'), cache === null ? '—' : `${cache.toFixed(1)}%`]
  ]
  return (
    <div className="space-y-3 rounded-lg border bg-card p-3 text-card-foreground">
      <dl className="grid grid-cols-3 gap-2">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {!usage && data.source === 'request' && data.entries.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t(
            'myHarness.missingWindow',
            'Set the context window in model settings to see the percentage.'
          )}
        </p>
      )}
      {context && (
        <Progress
          className="h-1.5"
          value={context.filled}
          aria-label={t('myHarness.context', 'Context usage')}
        />
      )}
      {context?.tokens && (
        <p className="text-xs tabular-nums text-muted-foreground">
          {context.tokens.used} / {context.tokens.window} {t('myHarness.tokenUnit', 'tokens')}
        </p>
      )}
    </div>
  )
}

function ContextGroup({
  name,
  group,
  total,
  scale,
  filter
}: {
  name: string
  group: ReturnType<typeof groupContextEntries>['groups'][number][1]
  total: number
  scale: number
  filter: string
}) {
  const t = useTranslate()
  const entries =
    !filter || name.toLowerCase().includes(filter)
      ? group.entries
      : group.entries.filter(
          (entry) =>
            entry.label?.toLowerCase().includes(filter) || entry.text.toLowerCase().includes(filter)
        )
  if (!entries.length) {
    return null
  }
  const share = total > 0 ? (group.tokens * 100) / total : 0
  return (
    <Collapsible defaultOpen={Boolean(filter)}>
      <CollapsibleTrigger variant="row" className="gap-2 px-2 py-2.5">
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground group-data-[state=open]:rotate-90" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className="truncate">
              {name}{' '}
              <span className="text-xs font-normal text-muted-foreground">{entries.length}</span>
            </span>
            <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
              {group.estimated && '≈'}
              {formatContextTokenCount(group.tokens * scale)} · {share.toFixed(1)}%
            </span>
          </span>
          <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-muted-foreground"
              style={{ width: `${share}%` }}
            />
          </span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="ml-3.5 border-l pl-2">
        {entries.map((entry) => (
          <Collapsible key={entry.position}>
            <CollapsibleTrigger variant="row" className="gap-2 px-2 text-xs font-normal">
              <ChevronRight className="size-3 shrink-0 text-muted-foreground group-data-[state=open]:rotate-90" />
              <span className="text-muted-foreground">#{entry.position}</span>
              <span className="min-w-0 flex-1 truncate">
                {entry.label || entry.text.slice(0, 120)}
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {entry.tokens == null && '≈'}
                {Math.round(entry.count * scale).toLocaleString(getIntlLocale())}
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <pre className="scrollbar-sleek mb-2 max-h-72 select-text overflow-auto rounded-md bg-muted p-3 font-mono text-chat-code whitespace-pre-wrap wrap-anywhere">
                {entry.text}
              </pre>
              {entry.truncated && (
                <p className="pb-2 text-xs text-muted-foreground">
                  {t('myHarness.inspector.truncated', 'Only part of this entry is available.')}
                </p>
              )}
            </CollapsibleContent>
          </Collapsible>
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

export function ContextInspector({
  data,
  embedded = false
}: {
  data: ContextInspection
  embedded?: boolean
}) {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const filter = search.trim().toLowerCase()
  const { groups, total } = useMemo(() => groupContextEntries(data.entries), [data.entries])
  const names = categoryNames(t)
  const placeholder = t('myHarness.inspector.search', 'Search context')
  const source = {
    journal: t(
      'myHarness.inspector.journal',
      'Loaded session records since the last clear or compaction. Actual model input may differ.'
    ),
    request: t('myHarness.inspector.request', 'Latest model request'),
    sample: t('myHarness.sample', 'Sample data')
  }
  return (
    <div className="min-w-0 space-y-4">
      {!embedded && (
        <>
          <div className="space-y-1">
            <h3 className="text-sm font-medium">{source[data.source]}</h3>
          </div>
          <ModelReadout data={data} />
        </>
      )}
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">
          {t('myHarness.inspector.share', 'Share of listed tokens. ≈ marks estimates.')}
        </p>
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          inset="leadingIcon"
          density="compact"
          value={search}
          placeholder={placeholder}
          aria-label={placeholder}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="divide-y">
        {groups.map(([kind, group]) => (
          <ContextGroup
            key={`${kind}-${Boolean(filter)}`}
            name={names[kind]}
            group={group}
            total={total}
            scale={embedded && total && data.inputTokens != null ? data.inputTokens / total : 1}
            filter={filter}
          />
        ))}
        <p className="hidden py-4 text-center text-xs text-muted-foreground only:block">
          {filter
            ? t('myHarness.inspector.noMatches', 'No matches')
            : t('myHarness.inspector.empty', 'No context entries available.')}
        </p>
      </div>
    </div>
  )
}
