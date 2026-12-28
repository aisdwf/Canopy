import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { formatContextTokenCount as tokens } from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import { categories, colors, duration, phases, phaseColors, type Point } from './finch-metrics'
import { useFinchLabels } from './finch-labels'

export function Section({
  title,
  actions,
  children
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3 text-card-foreground">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  )
}

export function Switches({
  labels,
  active,
  change
}: {
  labels: string[]
  active: number
  change: (index: number) => void
}) {
  return (
    <div className="flex rounded-md bg-muted p-0.5">
      {labels.map((label, i) => (
        <span
          key={label}
          className={cn('inline-flex rounded-md', i === active && 'bg-background shadow-xs')}
        >
          <Button
            type="button"
            variant={i === active ? 'ghost' : 'ghost-muted'}
            size="xs"
            aria-pressed={i === active}
            onClick={() => change(i)}
          >
            {label}
          </Button>
        </span>
      ))}
    </div>
  )
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="size-2 shrink-0 rounded-sm" style={{ background: color }} />
      {label}
    </span>
  )
}

export function Composition({
  point,
  windowTokens,
  compact
}: {
  point: Point
  windowTokens?: number
  compact: boolean
}) {
  const l = useFinchLabels()
  const used = point.total
  const ratio = windowTokens ? used / windowTokens : 1
  return (
    <Section
      title={l.composition}
      actions={
        <span className="font-medium">
          {point.estimated ? '≈' : ''}
          {tokens(used)}
          {windowTokens
            ? ` / ${tokens(windowTokens)} · ${(ratio * 100).toFixed(1)}%`
            : ` ${l.tokenUnit}`}
        </span>
      }
    >
      <div className="flex h-3 overflow-hidden rounded bg-muted">
        {point.parts.map((value, i) => (
          <div
            key={categories[i]}
            style={{
              width: `${(value / Math.max(1, point.total)) * Math.min(1, ratio) * 100}%`,
              background: colors[i]
            }}
          />
        ))}
      </div>
      <div className={cn('grid gap-x-4 gap-y-1.5', !compact && '@sm:grid-cols-2')}>
        {point.parts.map(
          (value, i) =>
            value > 0 && (
              <div className="flex items-center justify-between gap-1" key={categories[i]}>
                <Key color={colors[i]} label={l.categories[categories[i]]} />
                <span className="text-muted-foreground">
                  ≈{tokens(value)} · {((value * 100) / point.total).toFixed(1)}%
                </span>
              </div>
            )
        )}
        {!!windowTokens && (
          <div className="flex justify-between">
            <Key label={l.remaining} color="var(--muted)" />
            {tokens(Math.max(0, windowTokens - used))}
          </div>
        )}
      </div>
    </Section>
  )
}

function tokenValues(point: Point) {
  return [point.cached, point.measured - point.cached, point.input - point.measured, point.output]
}

export function Distribution({
  total,
  points,
  timing = false,
  compact = false,
  select
}: {
  total: Point
  points: Point[]
  timing?: boolean
  compact?: boolean
  select: (index: number) => void
}) {
  const l = useFinchLabels()
  const values = timing ? total.timing : tokenValues(total)
  const palette = timing ? phaseColors : colors
  const labels = timing ? phases.map((key) => l[key]) : [l.cached, l.input, l.unknown, l.output]
  const sum = values.reduce((a, b) => a + b, 0)
  const format = timing ? duration : tokens
  const [hover, setHover] = useState<number>()
  let position = 0
  const stops = values.map((value, i) => {
    const start = position
    position += (100 * value) / (sum || 1)
    return `${palette[i]} ${start}% ${position}%`
  })
  const partial = !timing && (total.estimated || total.missingOutput || total.missingCache)
  return (
    <Section
      title={timing ? l.timing : l.tokens}
      actions={partial ? <span className="text-muted-foreground">{l.partial}</span> : null}
    >
      <div className="flex flex-1 flex-wrap items-center justify-center gap-4">
        {!compact && (
          <div
            className="grid size-24 shrink-0 place-items-center rounded-full"
            style={{ background: sum ? `conic-gradient(${stops.join(',')})` : 'var(--muted)' }}
          >
            <div className="grid size-19 place-items-center rounded-full bg-card font-semibold">
              {!timing && total.estimated ? '≈' : ''}
              {sum ? format(hover == null ? sum : values[hover]) : '—'}
            </div>
          </div>
        )}
        <div className="min-w-44 flex-1 space-y-1.5" onMouseLeave={() => setHover(undefined)}>
          {labels.map(
            (label, i) =>
              values[i] > 0 && (
                <div
                  key={label}
                  className="flex items-center justify-between gap-1"
                  onMouseEnter={() => setHover(i)}
                >
                  <Key
                    label={timing && i >= 1 && i <= 3 ? `≈ ${label}` : label}
                    color={palette[i]}
                  />
                  <span className="whitespace-nowrap">
                    {format(values[i])}{' '}
                    <span className="inline-block w-11 text-right text-muted-foreground">
                      {((100 * values[i]) / sum).toFixed(1)}%
                    </span>
                  </span>
                </div>
              )
          )}
        </div>
      </div>
      <div className="flex h-2.5 overflow-hidden rounded-sm bg-muted">
        {points.map((point) => {
          const parts = timing ? point.timing : tokenValues(point)
          const weight = parts.reduce((a, b) => a + b, 0)
          return (
            weight > 0 && (
              <button
                type="button"
                key={point.index}
                aria-label={`${l.step} ${point.index + 1} · ${format(weight)}`}
                onClick={() => select(point.index)}
                className="flex cursor-pointer hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                style={{ width: `${(weight / sum) * 100}%` }}
              >
                {parts.map(
                  (value, i) =>
                    value > 0 && (
                      <span
                        key={labels[i]}
                        className="h-full"
                        style={{
                          width: `${(value / weight) * 100}%`,
                          background: palette[i],
                          opacity: hover == null || hover === i ? 1 : 0.25
                        }}
                      />
                    )
                )}
              </button>
            )
          )
        })}
      </div>
    </Section>
  )
}
