import { FinchLivePhase } from '../harness/FinchLivePhase'
import { useIntlLocale } from '@/i18n/use-translate'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { cn } from '@/lib/class-names'
import type { HarnessStep } from '../../../../../shared/harness-history'
import type { HarnessMessage } from '../../../../../shared/harness'
import { messageEntries } from '../../../../../shared/harness-entries'
import { requestSnapshot } from '../harness/harness-observation'
import type { LivePhase } from '../harness/harness-store'
import { ContextInspector } from './ContextInspector'
import { Composition, Distribution, Section } from './FinchCharts'
import { Timeline } from './FinchTimeline'
import { Events, ToolActivity } from './FinchActivity'
import { useFinchLabels } from './finch-labels'
import { summarizeSteps, addedEntries, duration, speed, cacheRate } from './finch-metrics'

type Data = { steps: HarnessStep[]; messages: HarnessMessage[] }
function RequestBrowser({
  steps,
  messages,
  index,
  select
}: Data & { index: number; select: (index: number) => void }) {
  const l = useFinchLabels()
  const locale = useIntlLocale()
  const [base, setBase] = useState(-1)
  const step = steps[index]
  const compare = step.status === 'ok' && steps[base]?.status === 'ok' && base !== index
  const approvalMs = step.tools.reduce((sum, tool) => sum + tool.approvalMs, 0)
  const toolMs = step.tools.reduce((sum, tool) => sum + tool.elapsedMs, 0) - approvalMs
  const snapshot = useMemo(() => requestSnapshot(steps, messages, index), [steps, messages, index])
  const diff = useMemo(() => {
    if (!compare) {
      return null
    }
    const before = requestSnapshot(steps, messages, base).entries
    return {
      added: addedEntries(before, snapshot.entries),
      removed: addedEntries(snapshot.entries, before)
    }
  }, [compare, steps, messages, base, snapshot])
  const reply = messages[step.end]
  const calls = reply?.role === 'assistant' ? reply.tool_calls : undefined
  return (
    <Section
      title={l.browser}
      actions={
        <div className="flex flex-wrap gap-1">
          <Select value={String(index)} onValueChange={(v) => select(Number(v))}>
            <SelectTrigger size="xs" aria-label={l.step}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {steps.map((candidate, i) => (
                <SelectItem value={String(i)} key={candidate.end}>
                  #{i + 1}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            disabled={step.status !== 'ok'}
            value={compare ? String(base) : '-1'}
            onValueChange={(v) => setBase(Number(v))}
          >
            <SelectTrigger size="xs" aria-label={l.delta}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="-1">{l.baseline}</SelectItem>
              {steps.map(
                (candidate, i) =>
                  candidate.status === 'ok' &&
                  i !== index && (
                    <SelectItem value={String(i)} key={candidate.end}>
                      {l.delta} · #{i + 1}
                    </SelectItem>
                  )
              )}
            </SelectContent>
          </Select>
        </div>
      }
    >
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
        <span className="truncate font-medium text-card-foreground">{step.model}</span>
        <span>
          {l.modelTime} {duration(step.elapsedMs)}
        </span>
        {step.firstTokenMs != null && (
          <span>
            {l.waiting} {duration(step.firstTokenMs)}
          </span>
        )}
        {step.tools.length > 0 && (
          <span>
            {l.tool} {duration(toolMs)}
          </span>
        )}
        {approvalMs > 0 && (
          <span>
            {l.approval} {duration(approvalMs)}
          </span>
        )}
        <span>
          {l.totalInput} {step.inputTokens?.toLocaleString(locale) ?? '—'}
        </span>
        <span>
          {l.cached} {step.cachedInputTokens?.toLocaleString(locale) ?? '—'}
        </span>
        <span>
          {l.output} {step.outputTokens?.toLocaleString(locale) ?? '—'}
        </span>
      </div>
      <div className="scrollbar-sleek max-h-[32rem] space-y-2 overflow-y-auto">
        <details>
          <summary className="cursor-pointer truncate">
            {l.prompt} · {messages[step.turn]?.content}
          </summary>
          <pre className="my-2 whitespace-pre-wrap wrap-anywhere select-text">
            {messages[step.turn]?.content}
          </pre>
        </details>
        {step.status !== 'ok' ? (
          <div className="text-muted-foreground">
            {l[step.status]} · {l.unavailable}
          </div>
        ) : (
          <details>
            <summary className="cursor-pointer truncate">
              {l.response} · {calls?.map((call) => call.function.name).join(', ') || reply?.content}
            </summary>
            <pre className="my-2 whitespace-pre-wrap wrap-anywhere select-text">
              {reply?.content}
            </pre>
            {calls?.map((call, i) => (
              <div key={call.id} className="my-2 rounded bg-muted p-2">
                <strong>{call.function.name}</strong>{' '}
                {step.tools[i] && duration(step.tools[i].elapsedMs - step.tools[i].approvalMs)}
                <pre className="whitespace-pre-wrap wrap-anywhere select-text">
                  {call.function.arguments}
                  {'\n'}
                  {messages[step.end + i + 1]?.role === 'tool'
                    ? messages[step.end + i + 1].content
                    : ''}
                </pre>
              </div>
            ))}
          </details>
        )}
        {step.status === 'ok' &&
          (diff ? (
            (['added', 'removed'] as const).map((kind) => (
              <div key={kind}>
                <h4 className="mb-1 font-medium">
                  {l[kind]} · {diff[kind].length}
                </h4>
                {!!diff[kind].length && (
                  <ContextInspector embedded data={{ source: 'request', entries: diff[kind] }} />
                )}
              </div>
            ))
          ) : (
            <ContextInspector embedded data={{ source: 'request', ...snapshot }} />
          ))}
      </div>
    </Section>
  )
}

export function FinchDashboard({
  steps,
  messages,
  live,
  compact = false,
  action
}: Data & { live?: LivePhase; compact?: boolean; action?: ReactNode }) {
  const l = useFinchLabels()
  const locale = useIntlLocale()
  const { points, turns, runs, total } = useMemo(
    () => summarizeSteps(steps, messages),
    [steps, messages]
  )
  const [pin, setPin] = useState<number>()
  const [hover, setHover] = useState<number>()
  const index = Math.min(hover ?? pin ?? steps.length - 1, steps.length - 1)
  const selected = points[index]
  const step = steps[index]
  const section = useRef<HTMLDivElement>(null)
  const select = (i: number) => {
    setPin(i)
    setHover(undefined)
  }
  const jump = (i: number) => {
    select(i)
    section.current?.scrollIntoView({ block: 'nearest' })
  }
  const cache = total && cacheRate(total)
  const tps = total && speed(total)
  const stats = total
    ? [
        [l.turns, turns.length],
        [l.steps, steps.length],
        [l.calls, runs.filter((run) => run.status !== 'skipped').length],
        [l.elapsed, duration(total.duration)],
        [l.cache, cache == null ? '—' : `${cache.toFixed(1)}%`],
        [l.speed, tps == null ? '—' : `${tps.toFixed(1)} TPS`]
      ]
    : []
  const columns = cn('grid gap-3', !compact && '@3xl:grid-cols-2')
  return (
    <div className="scrollbar-sleek @container h-full min-h-0 min-w-0 flex-1 overflow-y-auto bg-background text-xs text-foreground tabular-nums">
      <div className={cn('mx-auto max-w-7xl space-y-3 p-3', !compact && '@xl:p-5')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold">
              {compact ? (steps.at(-1)?.model ?? l.title) : l.title}
            </h2>
            {!compact && (
              <div className="truncate text-muted-foreground">{messages[0]?.content}</div>
            )}
          </div>
          {live && <FinchLivePhase live={live} />}
          {action}
        </div>
        {total && selected && step ? (
          <>
            <dl
              className={cn(
                'grid grid-cols-3 gap-3 rounded-lg border bg-card p-3 text-card-foreground',
                !compact && '@2xl:grid-cols-6'
              )}
            >
              {stats.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 text-sm font-semibold">{value}</dd>
                </div>
              ))}
            </dl>
            {compact && <Composition compact point={selected} windowTokens={step.windowTokens} />}
            {compact && <ToolActivity compact runs={runs} select={jump} />}
            <div className={columns}>
              {!compact && <Distribution total={total} points={points} select={jump} />}
              <Distribution total={total} points={points} timing compact={compact} select={jump} />
            </div>
            <div ref={section} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
                <span>
                  {l.turn} {selected.turn} · {l.step} {index + 1} · {duration(selected.duration)}
                </span>
                {step.reasoningObserved ||
                step.reasoningTokens != null ||
                step.decode?.reasoning ? (
                  <span>
                    {l.reasoning}{' '}
                    {step.decode?.reasoning ? `≈ ${duration(step.decode.reasoning)}` : l.unsplit}
                    {step.reasoningTokens != null &&
                      ` · ${step.reasoningTokens.toLocaleString(locale)} ${l.tokenUnit}`}
                  </span>
                ) : null}
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={pin == null}
                  onClick={() => {
                    setPin(undefined)
                    setHover(undefined)
                  }}
                >
                  {l.latest}
                </Button>
              </div>
              <div className={columns}>
                <div className="min-w-0 space-y-3">
                  {!compact && (
                    <Composition
                      compact={false}
                      point={selected}
                      windowTokens={step.windowTokens}
                    />
                  )}
                  <Timeline
                    points={points}
                    turns={turns}
                    current={index}
                    compact={compact}
                    select={select}
                    preview={setHover}
                  />
                </div>
                {!compact && (
                  <RequestBrowser steps={steps} messages={messages} index={index} select={select} />
                )}
              </div>
            </div>
            {!compact && <Events steps={steps} points={points} runs={runs} select={jump} />}
            {!compact && <ToolActivity compact={false} runs={runs} select={jump} />}
            <p className="text-2xs text-muted-foreground">{l.estimated}</p>
          </>
        ) : (
          !live && (
            <div className="space-y-3 py-4 text-muted-foreground">
              {messages.length ? l.legacy : l.empty}
              {!compact && messages.length > 0 && (
                <ContextInspector
                  embedded
                  data={{ source: 'journal', entries: messageEntries(messages) }}
                />
              )}
            </div>
          )
        )}
      </div>
    </div>
  )
}
