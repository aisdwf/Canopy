import type { HarnessMessage } from '../../../../../shared/harness'
import type { HarnessStep, HarnessToolRun } from '../../../../../shared/harness-history'
import { messageEntries } from '../../../../../shared/harness-entries'
import type { ContextEntry } from '../../../../../shared/agent-session/conversation-context/agent-session-context-usage'
import { groupContextEntries } from '../../../../../shared/native-chat/context-inspection'
import { stepDuration } from '../harness/harness-observation'

export const categories = [
  'system',
  'instructions',
  'schema',
  'user',
  'assistant',
  'call',
  'result'
] as const
export const colors = [
  'var(--chart-5)',
  'var(--chart-1)',
  'var(--agent-question)',
  'var(--chart-2)',
  'var(--status-success)',
  'var(--agent-working)',
  'var(--chart-3)'
]
export const phases = [
  'waiting',
  'reasoning',
  'text',
  'arguments',
  'model',
  'tool',
  'approval',
  'other'
] as const
export const phaseColors = [
  'var(--chart-1)',
  'var(--chart-3)',
  'var(--chart-2)',
  'var(--chart-5)',
  'var(--muted-foreground)',
  'var(--status-success)',
  'var(--agent-question)',
  'var(--border)'
]
export type Activity = {
  step: number
  name: string
  detail: string
  result: string
  resultTokens: number
  callIndex: number
  ms: number
  status: HarnessToolRun['status']
  approvalMs: number
}
export type Point = {
  index: number
  turn: number
  parts: number[]
  total: number
  duration: number
  input: number
  output: number
  cached: number
  measured: number
  speedTokens: number
  generation: number
  estimated: boolean
  missingCache: boolean
  missingOutput: boolean
  timing: number[]
}

export function duration(ms: number) {
  if (ms < 1000) {
    return `${Math.round(ms)} ms`
  }
  if (ms < 60000) {
    return `${(ms / 1000).toFixed(1)} s`
  }
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function counts(entries: readonly ContextEntry[]) {
  const { groups } = groupContextEntries(entries)
  return categories.map((kind) => groups.find(([key]) => key === kind)?.[1].tokens ?? 0)
}

function activityDetail(raw: string) {
  try {
    const args = JSON.parse(raw)
    for (const field of ['command', 'path', 'query']) {
      if (typeof args?.[field] === 'string') {
        return args[field]
      }
    }
  } catch {
    return raw
  }
  return raw === '{}' ? '.' : raw
}

export function summarizeSteps(steps: HarnessStep[], messages: HarnessMessage[]) {
  const runs: Activity[] = []
  let header = counts([])
  const history = counts([])
  let end = 0
  let turn = 0
  const points = steps.map((step, index): Point => {
    if (step.turn !== steps[index - 1]?.turn) {
      turn++
    }
    if (step.header) {
      header = counts(step.header)
    }
    const additions = counts(messageEntries(messages.slice(end, step.end)))
    end = step.end
    const parts = history.map((value, i) => {
      history[i] = value + additions[i]
      return history[i] + header[i]
    })
    const prompt = messages[step.turn]
    if (step.userOverride != null && prompt?.role === 'user') {
      const user = categories.indexOf('user')
      parts[user] +=
        counts([{ kind: 'user', text: step.userOverride }])[user] -
        counts([{ kind: 'user', text: prompt.content }])[user]
    }
    const sum = parts.reduce((a, b) => a + b, 0)
    const input = step.inputTokens ?? sum
    const validCache =
      step.cachedInputTokens != null && step.inputTokens != null && step.cachedInputTokens <= input
    const reply = messages[step.end]
    let toolMs = 0
    let approvalMs = 0
    step.tools.forEach((run, i) => {
      const call = reply?.role === 'assistant' ? reply.tool_calls?.[i] : undefined
      const result = messages[step.end + i + 1]
      const ms = Math.max(0, run.elapsedMs - run.approvalMs)
      toolMs += ms
      approvalMs += run.approvalMs
      if (call) {
        const content = result?.role === 'tool' ? result.content : ''
        runs.push({
          callIndex: i,
          resultTokens: groupContextEntries([{ kind: 'result', text: content }]).total,
          step: index,
          name: call.function.name,
          detail: activityDetail(call.function.arguments),
          result: content,
          ms,
          approvalMs: run.approvalMs,
          status: run.status
        })
      }
    })
    const wait = step.firstTokenMs ?? 0
    const { reasoning = 0, text = 0, arguments: args = 0 } = step.decode ?? {}
    const remainder = Math.max(0, step.elapsedMs - wait - reasoning - text - args)
    const unclassified = step.firstTokenMs == null ? remainder : 0
    const measuredSpeed = step.outputTokens != null && step.generationMs
    return {
      index,
      turn,
      parts: sum ? parts.map((value) => (value * input) / sum) : parts,
      total: input,
      duration: stepDuration(step),
      input,
      estimated: step.inputTokens == null,
      output: step.outputTokens ?? 0,
      missingOutput: step.outputTokens == null,
      cached: validCache ? (step.cachedInputTokens ?? 0) : 0,
      measured: validCache ? input : 0,
      missingCache: !validCache,
      generation: measuredSpeed || 0,
      speedTokens: measuredSpeed ? (step.outputTokens ?? 0) : 0,
      timing: [
        wait,
        reasoning,
        text,
        args,
        unclassified,
        toolMs,
        approvalMs,
        step.preparationMs + remainder - unclassified
      ]
    }
  })
  const turns: Point[] = []
  for (const point of points) {
    const previous = turns.at(-1)
    if (previous?.turn === point.turn) {
      turns.pop()
      turns.push(combine(previous, point))
    } else {
      turns.push(point)
    }
  }
  return { points, turns, runs, total: points.length ? points.reduce(combine) : null }
}

function combine(a: Point, b: Point): Point {
  return {
    ...b,
    duration: a.duration + b.duration,
    input: a.input + b.input,
    output: a.output + b.output,
    cached: a.cached + b.cached,
    measured: a.measured + b.measured,
    generation: a.generation + b.generation,
    speedTokens: a.speedTokens + b.speedTokens,
    estimated: a.estimated || b.estimated,
    missingCache: a.missingCache || b.missingCache,
    missingOutput: a.missingOutput || b.missingOutput,
    timing: a.timing.map((ms, i) => ms + b.timing[i])
  }
}

export function cacheRate(point: Point) {
  return point.measured ? (point.cached * 100) / point.measured : null
}
export function speed(point: Point) {
  return point.generation ? (point.speedTokens * 1000) / point.generation : null
}

export function addedEntries(before: readonly ContextEntry[], after: readonly ContextEntry[]) {
  const occurrences = new Map<string, number>()
  function key(entry: ContextEntry) {
    return JSON.stringify([entry.kind, entry.label, entry.text])
  }
  for (const entry of before) {
    const id = key(entry)
    occurrences.set(id, (occurrences.get(id) ?? 0) + 1)
  }
  return after.filter((entry) => {
    const id = key(entry)
    const remaining = occurrences.get(id) ?? 0
    if (!remaining) {
      return true
    }
    occurrences.set(id, remaining - 1)
    return false
  })
}
