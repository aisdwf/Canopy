import { useEffect, useMemo, useState } from 'react'
import {
  CircleCheck,
  CircleDot,
  Clock3,
  FlaskConical,
  MessageCircle,
  SlidersHorizontal
} from 'lucide-react'
import { toast } from 'sonner'
import { RailPageBody, RailPageNotice, RailPageScroll } from '@/components/rail-page/RailPage'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue
} from '@/components/ui/select'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GiteaSnapshot } from '../../../../../shared/source-control/gitea-board'
import type { WorkflowIssue } from '../../../../../shared/source-control/gitea-workflow'
import { BoardPreferences } from './BoardSettings'
import { IssueDetail, stageNames } from './IssueDetail'
import { IssueLabels } from './IssueLabels'
import { IssueWorktrees, useIssueWorktrees } from './IssueWorktrees'
import { classify, stages, type Card, type Preferences } from './board-model'
import { CompletionFilter } from './CompletionFilter'
import { usePreferences, useTimelines } from './use-board-data'

const icons = {
  pending: CircleDot,
  replied: MessageCircle,
  retesting: FlaskConical,
  done: CircleCheck
}

function Filter({
  label,
  value,
  choices,
  change
}: {
  label: string
  value: string
  choices: string[]
  change: (value: string) => void
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger size="sm" density="compact" aria-label={label} className="max-w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{label}</SelectItem>
        {choices.map((choice) => (
          <SelectItem key={choice} value={choice}>
            {choice}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function countdown(remaining: number, formatter: Intl.RelativeTimeFormat) {
  const minutes = Math.abs(remaining) / 60000
  const unit = minutes < 60 ? 'minute' : minutes < 1440 ? 'hour' : 'day'
  const value = minutes / { minute: 1, hour: 60, day: 1440 }[unit]
  return formatter.format(remaining < 0 ? -Math.floor(value) : Math.ceil(value), unit)
}

function IssueCard({
  card,
  links,
  onClick,
  formatter
}: {
  card: Card
  links: ReturnType<typeof useIssueWorktrees>
  onClick: () => void
  formatter: Intl.RelativeTimeFormat
}) {
  const t = useTranslate()
  const { issue, mark, risk, remaining, stale } = card
  return (
    <article
      className={cn('rounded-xl border bg-card text-card-foreground', mark.hidden && 'opacity-60')}
    >
      <button
        type="button"
        onClick={onClick}
        className="flex w-full flex-col gap-2 rounded-t-xl p-3 text-left hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <span className="flex w-full items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{issue.repo}</span>
          <span className="shrink-0 font-mono">#{issue.number}</span>
        </span>
        <span className="line-clamp-3 text-sm font-medium wrap-anywhere">{issue.title}</span>
        <IssueLabels issue={issue} />
        <span className="flex w-full items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{issue.assignees.join(', ') || issue.author}</span>
          <span className="ml-auto flex items-center gap-1">
            <MessageCircle className="size-3" />
            {issue.comments}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
          {issue.state === 'closed'
            ? t('myHarness.board.closed', 'Closed')
            : t('myHarness.open', 'Open')}
          {issue.state === 'open' && card.deadline !== null && (
            <span
              className={cn(
                'flex items-center gap-1',
                risk === 'overdue' && 'text-destructive',
                risk === 'soon' && 'text-status-warning-text'
              )}
            >
              <Clock3 className="size-3" />
              {!issue.due && 'SLA '}
              {countdown(remaining, formatter)}
            </span>
          )}
          {stale && (
            <Badge variant="compactWarning">{t('myHarness.board.stale', 'Needs update')}</Badge>
          )}
          {mark.stage && (
            <Badge variant="compactMuted">{t('myHarness.board.manual', 'Manual')}</Badge>
          )}
          {mark.duplicate && (
            <span className="truncate">
              {t('myHarness.board.duplicate', 'Duplicate of')} {mark.duplicate}
            </span>
          )}
        </span>
      </button>
      <div className="flex flex-wrap gap-1 border-t px-1.5 py-1">
        <IssueWorktrees issue={issue} links={links} />
      </div>
    </article>
  )
}

export function GiteaBoard({
  snapshot,
  selected,
  setSelected,
  refresh
}: {
  snapshot: GiteaSnapshot
  selected: string
  setSelected: (id: string) => void
  refresh: (updated?: WorkflowIssue, commented?: boolean) => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const formatter = useMemo(() => new Intl.RelativeTimeFormat(locale, { style: 'short' }), [locale])
  const { value: prefs, save } = usePreferences(snapshot.scope)
  const [settings, setSettings] = useState(false)
  const links = useIssueWorktrees()
  const [query, setQuery] = useState('')
  const [repo, setRepo] = useState('all')
  const [priority, setPriority] = useState('all')
  const [risk, setRisk] = useState('all')
  const [showHidden, setShowHidden] = useState(false)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000)
    return () => clearInterval(timer)
  }, [])
  const { issues, login } = snapshot
  const { cache, retry } = useTimelines(
    snapshot,
    prefs.repos,
    issues.find((item) => item.id === selected)
  )
  const repositories = [...new Set(issues.map((item) => item.repo))].sort()
  const choices = prefs.repos.length ? prefs.repos : repositories
  const cards = issues
    .filter((item) => !prefs.repos.length || prefs.repos.includes(item.repo))
    .map((item) => classify(item, login, cache.get(item.id)?.data ?? undefined, prefs, now))
  const active = cards.find((card) => card.issue.id === selected)
  const needle = query.trim().toLowerCase()
  const matching = cards.filter(
    ({ issue, mark, priority: p, visibleByCompletion }) =>
      visibleByCompletion &&
      (!mark.hidden || showHidden) &&
      (repo === 'all' || issue.repo === repo) &&
      (priority === 'all' || priority === p) &&
      [issue.id, issue.title, ...issue.labels, ...issue.assignees]
        .join(' ')
        .toLowerCase()
        .includes(needle)
  )
  const filters = [
    { id: 'all', label: t('myHarness.board.all', 'All'), matches: () => true },
    {
      id: 'overdue',
      label: t('myHarness.board.overdue', 'Overdue'),
      matches: (c: Card) => c.risk === 'overdue'
    },
    {
      id: 'soon',
      label: t('myHarness.board.soon', 'Due within 12h'),
      matches: (c: Card) => c.risk === 'soon'
    },
    {
      id: 'stale',
      label: t('myHarness.board.stale', 'Needs update'),
      matches: (c: Card) => c.stale
    }
  ]
  const counted = matching.filter((card) => !card.mark.hidden)
  const visible = matching
    .filter(filters.find((f) => f.id === risk)?.matches ?? filters[0].matches)
    .sort((a, b) => a.remaining - b.remaining || b.issue.updated - a.issue.updated)
  const search = t('myHarness.issueSearch', 'Search repository, #number, title, label or assignee')
  const names = stageNames(t)
  const open = cards.filter((card) => card.issue.state === 'open' && !card.mark.hidden)
  const pending = open.some(({ issue }) => !cache.has(issue.id))
  const incomplete = open.some(
    ({ issue }) => cache.get(issue.id)?.data === null || cache.get(issue.id)?.data?.commentsOnly
  )
  function update(next: Preferences) {
    if (!save(next)) {
      toast.error(t('myHarness.board.localError', 'Could not save changes on this device.'))
      return
    }
    if (settings) {
      setRepo('all')
    }
    setSettings(false)
    if (active) {
      toast.success(t('myHarness.board.markSaved', 'Local annotations saved'))
    }
  }
  return (
    <>
      <RailPageBody className={active ? 'hidden' : undefined}>
        <div className="rail-page-row-gutter flex flex-wrap items-center gap-2 pt-3">
          <Input
            className="h-8 min-w-40 flex-1"
            type="search"
            density="compact"
            placeholder={search}
            aria-label={search}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Filter
            label={t('myHarness.board.repos', 'All repositories')}
            choices={choices}
            value={repo}
            change={setRepo}
          />
          <Filter
            label={t('myHarness.board.priorities', 'All priorities')}
            choices={['P0', 'P1', 'P2']}
            value={priority}
            change={setPriority}
          />
          <Button size="sm" variant="outline" onClick={() => setSettings(true)}>
            <SlidersHorizontal />
            {t('myHarness.board.options', 'Board settings')}
          </Button>
        </div>
        <div className="rail-page-row-gutter flex flex-wrap items-center gap-2 border-b py-2 text-xs">
          {filters.map((f) => (
            <Button
              key={f.id}
              size="xs"
              variant={risk === f.id ? 'secondary' : 'ghost'}
              aria-pressed={risk === f.id}
              onClick={() => setRisk(f.id)}
            >
              {f.label}
              <span
                className={cn(
                  'tabular-nums',
                  f.id === 'overdue' && counted.some(f.matches) && 'text-destructive'
                )}
              >
                {counted.filter(f.matches).length}
              </span>
            </Button>
          ))}
          {pending && (
            <span className="text-muted-foreground">
              {t('myHarness.board.reading', 'Loading activity…')}
            </span>
          )}
          <CompletionFilter prefs={prefs} update={update} />
          <label className="flex items-center gap-1.5">
            <Checkbox checked={showHidden} onCheckedChange={(value) => setShowHidden(!!value)} />
            {t('myHarness.board.hidden', 'Show ignored')}
          </label>
        </div>
        {(incomplete || snapshot.partial) && (
          <RailPageNotice>
            <p role="status" className="text-xs text-status-warning-text">
              {snapshot.partial
                ? t('myHarness.board.partial', 'Some issues could not be loaded. Refresh to retry.')
                : t(
                    'myHarness.board.unknown',
                    'Some activity is unavailable. These issues are excluded from reminders.'
                  )}
            </p>
          </RailPageNotice>
        )}
        {!visible.length ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {t('myHarness.noIssues', 'No matching issues')}
          </p>
        ) : (
          <RailPageScroll className="scrollbar-sleek min-h-0 flex-1 overflow-auto">
            <div
              className={cn(
                'rail-page-row-gutter grid grid-cols-1 gap-4 pb-5 @min-[36rem]/rail-page:grid-cols-2',
                prefs.showDone
                  ? '@min-[58rem]/rail-page:grid-cols-4'
                  : '@min-[58rem]/rail-page:grid-cols-3'
              )}
            >
              {stages
                .filter((stage) => prefs.showDone || stage !== 'done')
                .map((stage) => {
                  const Icon = icons[stage]
                  const lane = visible.filter((card) => card.stage === stage)
                  if (stage === 'done') {
                    lane.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
                  }
                  return (
                    <section key={stage} className="min-w-0">
                      <h2 className="sticky top-0 z-10 flex items-center gap-2 bg-background py-3 text-sm font-semibold">
                        <Icon className="size-4 text-muted-foreground" />
                        {names[stage]}
                        <span className="text-xs font-normal text-muted-foreground">
                          {lane.length}
                        </span>
                      </h2>
                      <div className="space-y-2">
                        {lane.map((card) => (
                          <IssueCard
                            key={card.issue.id}
                            card={card}
                            links={links}
                            formatter={formatter}
                            onClick={() => setSelected(card.issue.id)}
                          />
                        ))}
                      </div>
                    </section>
                  )
                })}
            </div>
          </RailPageScroll>
        )}
        {settings && (
          <BoardPreferences
            scope={snapshot.scope}
            prefs={prefs}
            repositories={repositories}
            onClose={() => setSettings(false)}
            onSave={update}
          />
        )}
      </RailPageBody>
      {active && (
        <IssueDetail
          key={selected}
          card={active}
          scope={snapshot.scope}
          links={links}
          refresh={refresh}
          timeline={cache.get(selected)?.data}
          retry={retry}
          onSave={(mark) => {
            const doneAt = mark.stage === 'done' ? (active.mark.doneAt ?? Date.now()) : undefined
            update({ ...prefs, marks: { ...prefs.marks, [selected]: { ...mark, doneAt } } })
          }}
        />
      )}
    </>
  )
}
