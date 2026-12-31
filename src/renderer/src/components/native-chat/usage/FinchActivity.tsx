import { useIntlLocale } from '@/i18n/use-translate'
import { useState } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Section, Switches } from './FinchCharts'
import { duration, type Activity, type Point } from './finch-metrics'
import { formatContextTokenCount } from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import { useFinchLabels } from './finch-labels'
import type { HarnessStep } from '../../../../../shared/harness-history'

function rank(runs: Activity[], byTarget: boolean) {
  const groups = new Map<string, Activity[]>()
  for (const run of runs) {
    const name = byTarget ? run.detail : run.name
    const items = groups.get(name) ?? []
    items.push(run)
    groups.set(name, items)
  }
  return Array.from(groups, ([name, items]) => {
    const sum = items.reduce((n, run) => n + run.ms, 0)
    const longest = items.reduce((a, b) => (a.ms >= b.ms ? a : b))
    return {
      name,
      longest,
      values: [
        items.length,
        sum,
        sum / items.length,
        longest.ms,
        items.filter((run) => run.status === 'error').length,
        items.reduce((n, run) => n + run.resultTokens, 0)
      ]
    }
  })
}

export function ToolActivity({
  runs,
  compact,
  select
}: {
  runs: Activity[]
  compact: boolean
  select: (index: number) => void
}) {
  const l = useFinchLabels()
  const [mode, setMode] = useState(0)
  const [sort, setSort] = useState(1)
  const [direction, setDirection] = useState(-1)
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const labels = [l.tools, l.files, l.commands]
  const columns = [
    l.calls,
    compact ? l.elapsed : l.cumulative,
    l.average,
    l.longestRun,
    l.failures,
    l.categories.result
  ].slice(0, compact ? 2 : 6)
  const visible = runs.filter(
    (run) =>
      mode === 0 ||
      (mode === 1
        ? ['read', 'write', 'edit', 'grep', 'find', 'ls'].includes(run.name)
        : run.name === 'shell')
  )
  const groups = rank(
    visible.filter((run) => run.status !== 'skipped'),
    mode !== 0
  ).sort((a, b) => direction * (a.values[sort] - b.values[sort]))
  const log = visible.filter(
    (run) =>
      (!filter || filter === (mode ? run.detail : run.name)) &&
      [run.name, run.detail, l[run.status]]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )
  const Arrow = direction === 1 ? ArrowUp : ArrowDown
  return (
    <Section
      title={labels[mode]}
      actions={
        !compact && (
          <Switches
            labels={labels}
            active={mode}
            change={(value) => {
              setMode(value)
              setFilter('')
              setQuery('')
            }}
          />
        )
      }
    >
      {!visible.length ? (
        <div className="text-muted-foreground">{l.emptyRun}</div>
      ) : (
        <>
          <div className="scrollbar-sleek max-h-64 overflow-auto">
            <table className="w-full whitespace-nowrap text-left">
              <thead className="sticky top-0 z-10 bg-card text-muted-foreground">
                <tr>
                  <th>
                    <Button variant="ghost" size="xs" onClick={() => setFilter('')}>
                      {l.all}
                    </Button>
                  </th>
                  {columns.map((label, i) => (
                    <th
                      className="text-right"
                      key={label}
                      aria-sort={
                        i === sort ? (direction === 1 ? 'ascending' : 'descending') : undefined
                      }
                    >
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          setDirection(sort === i ? -direction : -1)
                          setSort(i)
                        }}
                      >
                        {label}
                        {sort === i && <Arrow />}
                      </Button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {groups.map(({ name, longest, values }) => (
                  <tr
                    key={name}
                    data-current={filter === name}
                    className="hover:bg-accent data-[current=true]:bg-accent"
                  >
                    <td className="min-w-16 max-w-0" title={name}>
                      <Button
                        variant="ghost"
                        size="xs"
                        className="w-full justify-start"
                        onClick={() => {
                          setFilter(filter === name ? '' : name)
                          if (compact) {
                            select(longest.step)
                          }
                        }}
                      >
                        <span className="truncate font-mono">{name}</span>
                      </Button>
                    </td>
                    {columns.map((label, i) => (
                      <td key={label} className="w-px px-2 py-1.5 text-right">
                        {i === 3 ? (
                          <Button variant="ghost" size="xs" onClick={() => select(longest.step)}>
                            {duration(longest.ms)}
                          </Button>
                        ) : i === 5 ? (
                          `≈${formatContextTokenCount(values[i])}`
                        ) : i === 0 || i === 4 ? (
                          values[i]
                        ) : (
                          duration(values[i])
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!compact && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-medium">
                  {l.activity} · {log.length}
                </h4>
                {filter && (
                  <Button variant="outline" size="xs" onClick={() => setFilter('')}>
                    {l.showAll}
                  </Button>
                )}
                <Input
                  type="search"
                  density="compact"
                  className="max-w-56"
                  placeholder={l.filter}
                  aria-label={l.filter}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              <div className="scrollbar-sleek max-h-64 divide-y overflow-auto">
                {log.map((run) => (
                  <div
                    key={`${run.step}-${run.callIndex}`}
                    className="flex flex-wrap items-center gap-2 py-1.5"
                  >
                    <Button size="xs" variant="outline" onClick={() => select(run.step)}>
                      #{run.step + 1}
                    </Button>
                    <details className="min-w-32 flex-1">
                      <summary className="cursor-pointer truncate font-mono hover:underline">
                        {run.name} · {run.detail}
                      </summary>
                      <pre className="scrollbar-sleek mt-2 max-h-52 overflow-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap wrap-anywhere select-text">
                        {run.detail}
                        {'\n'}
                        {run.result}
                      </pre>
                    </details>
                    <span
                      className={
                        run.status === 'error' ? 'text-destructive' : 'text-muted-foreground'
                      }
                    >
                      {l[run.status]}
                    </span>
                    {run.approvalMs > 0 && (
                      <span>
                        {l.approval} {duration(run.approvalMs)}
                      </span>
                    )}
                    <span>{duration(run.ms)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </Section>
  )
}

export function Events({
  steps,
  points,
  runs,
  select
}: {
  steps: HarnessStep[]
  points: Point[]
  runs: Activity[]
  select: (index: number) => void
}) {
  const l = useFinchLabels()
  const locale = useIntlLocale()
  const longest = points.reduce((a, b) => (a.duration >= b.duration ? a : b))
  const events: { index: number; label: string; detail: string; callIndex?: number }[] = [
    { index: longest.index, label: l.longest, detail: duration(longest.duration) }
  ]
  let growth = 0
  let peak = 0
  for (const [i, step] of steps.entries()) {
    const delta = points[i].total - (points[i - 1]?.total ?? 0)
    if (i > 0 && delta > growth) {
      growth = delta
      peak = i
    }
    if (i > 0 && step.model !== steps[i - 1].model) {
      events.push({ index: i, label: l.switch, detail: step.model })
    }
    if (step.status !== 'ok') {
      events.push({ index: i, label: l[step.status], detail: step.model })
    }
  }
  if (growth) {
    events.push({
      index: peak,
      label: l.growth,
      detail: `+${growth.toLocaleString(locale)}`
    })
  }
  const executed = runs.filter((run) => run.status !== 'skipped')
  if (executed.length) {
    const slow = executed.reduce((a, b) => (a.ms >= b.ms ? a : b))
    events.push({
      index: slow.step,
      label: l.slowest,
      detail: [slow.name, duration(slow.ms)].join(' · ')
    })
  }
  for (const run of runs) {
    if (run.status !== 'ok') {
      events.push({
        index: run.step,
        callIndex: run.callIndex,
        label: l[run.status],
        detail: run.name
      })
    }
  }
  return (
    <Section title={l.events}>
      <div className="scrollbar-sleek flex max-h-40 flex-wrap gap-2 overflow-auto">
        {events.map(({ index, label, detail, callIndex }) => (
          <Button
            key={`${steps[index].end}-${label}-${callIndex ?? 'request'}`}
            size="xs"
            variant="outline"
            onClick={() => select(index)}
          >
            #{index + 1} · {label} · {detail}
          </Button>
        ))}
      </div>
    </Section>
  )
}
