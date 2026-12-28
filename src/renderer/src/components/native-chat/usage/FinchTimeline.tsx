import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import { formatContextTokenCount as tokens } from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import { categories, colors, duration, speed, cacheRate, type Point } from './finch-metrics'
import { useFinchLabels } from './finch-labels'
import { Section, Switches } from './FinchCharts'

export function Timeline({
  points,
  turns,
  current,
  compact,
  select,
  preview
}: {
  points: Point[]
  turns: Point[]
  current: number
  compact: boolean
  select: (index: number) => void
  preview: (index?: number) => void
}) {
  const l = useFinchLabels()
  const [group, setGroup] = useState(0)
  const [delta, setDelta] = useState(0)
  const [metric, setMetric] = useState(0)
  const series = group ? turns : points
  const selected = series.findIndex((point) => point.index >= current)
  const data = series.map((point, i) => {
    const values = point.parts.map(
      (value, j) => value - (delta ? (series[i - 1]?.parts[j] ?? 0) : 0)
    )
    const positive = values.reduce((sum, v) => sum + Math.max(0, v), 0)
    const negative = values.reduce((sum, v) => sum + Math.max(0, -v), 0)
    const rate = [point.duration, speed(point), cacheRate(point)][metric]
    return { point, values, positive, negative, rate }
  })
  const max = data.reduce((n, row) => Math.max(n, row.positive), 1)
  const min = data.reduce((n, row) => Math.max(n, row.negative), 0)
  const scale = data.reduce((n, row) => Math.max(n, row.rate ?? 0), 1)
  const height = (value: number) => `${(value * 100) / (max + min)}%`
  const line = data
    .map(({ rate }, i) =>
      rate == null
        ? ''
        : [
            data[i - 1]?.rate == null ? 'M' : 'L',
            ((i + 0.5) * 100) / data.length,
            96 - (92 * rate) / scale
          ].join(' ')
    )
    .join(' ')
  const chosen = data[selected]
  const change = chosen ? chosen.point.total - (delta ? (series[selected - 1]?.total ?? 0) : 0) : 0
  const viewport = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = viewport.current
    if (node && selected === series.length - 1) {
      node.scrollLeft = node.scrollWidth
    }
  }, [selected, series.length])
  const unit = group ? l.turn : l.step
  return (
    <Section
      title={l.timeline}
      actions={<Switches labels={[l.step, l.turn]} active={group} change={setGroup} />}
    >
      {!compact && (
        <div className="flex flex-wrap justify-between gap-1">
          <Switches labels={[l.total, l.delta]} active={delta} change={setDelta} />
          <Switches labels={[l.elapsed, 'TPS', l.cache]} active={metric} change={setMetric} />
        </div>
      )}
      <div
        ref={viewport}
        className="scrollbar-sleek overflow-x-auto"
        onMouseLeave={() => preview()}
      >
        <div
          className={cn(
            'relative flex items-end justify-center overflow-hidden border-y border-dashed bg-muted/30',
            compact ? 'h-20' : 'h-36'
          )}
          style={{ minWidth: data.length * (compact ? 5 : 13) }}
        >
          {data.map(({ point, values }, i) => (
            <button
              type="button"
              key={point.index}
              aria-pressed={selected === i}
              aria-label={`${unit} ${i + 1}`}
              onMouseEnter={() => preview(point.index)}
              onClick={() => select(point.index)}
              className={cn(
                'relative h-full min-w-0 flex-1 cursor-pointer px-px focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                selected === i && 'bg-accent'
              )}
            >
              {([1, -1] as const).map((sign) => (
                <span
                  className={cn(
                    'absolute inset-x-px mx-auto flex h-full max-w-10',
                    sign === 1 ? 'flex-col-reverse' : 'flex-col'
                  )}
                  key={sign}
                  style={sign === 1 ? { bottom: height(min) } : { top: height(max) }}
                >
                  {values.map(
                    (v, j) =>
                      v * sign > 0 && (
                        <span
                          key={categories[j]}
                          style={{
                            background: colors[j],
                            height: height(Math.abs(v)),
                            opacity: selected === i ? 1 : 0.64
                          }}
                        />
                      )
                  )}
                </span>
              ))}
            </button>
          ))}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 size-full overflow-visible"
            aria-hidden="true"
          >
            <path
              d={line}
              stroke="currentColor"
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          </svg>
          {data.map(
            ({ point, rate }, i) =>
              rate != null && (
                <span
                  key={point.index}
                  className="pointer-events-none absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-1 ring-background"
                  style={{
                    left: `${((i + 0.5) * 100) / data.length}%`,
                    top: `${96 - (92 * rate) / scale}%`
                  }}
                />
              )
          )}
        </div>
      </div>
      {chosen && (
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span>
            {unit} {selected + 1} / {data.length} ·{' '}
            {chosen.point.estimated || (delta && series[selected - 1]?.estimated) ? '≈' : ''}
            {change < 0 ? '-' : ''}
            {tokens(Math.abs(change))}
          </span>
          <span className="flex items-center gap-1">
            <span className="h-px w-3 bg-foreground" />
            {chosen.rate == null
              ? '—'
              : metric === 0
                ? duration(chosen.rate)
                : `${chosen.rate.toFixed(1)}${metric === 1 ? ' TPS' : '%'}`}
          </span>
        </div>
      )}
    </Section>
  )
}
