import { agentSessionCurrentContextRows } from '../agent-session/conversation-context/agent-session-context-clear'
import {
  contextTokensFromUsage,
  type ContextEntry,
  type AgentSessionRequestSnapshot
} from '../agent-session/conversation-context/agent-session-context-usage'
import { isAgentSessionCompactionRow } from '../agent-session/conversation-context/agent-session-compaction'
import type { AgentJournalRenderItem } from '../agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../agent-session/lifecycle/records/agent-session-turn-record'
import type { NativeChatContextUsageSummary } from './native-chat-context-usage-summary'

export type ContextInspection = AgentSessionRequestSnapshot & {
  source: 'request' | 'journal' | 'sample'
  usage?: NativeChatContextUsageSummary | null
}

export function inferenceMetrics({
  inputTokens,
  cachedInputTokens,
  outputTokens,
  generationMs
}: AgentSessionRequestSnapshot) {
  const cache =
    inputTokens != null &&
    inputTokens > 0 &&
    cachedInputTokens != null &&
    cachedInputTokens >= 0 &&
    cachedInputTokens <= inputTokens
      ? (cachedInputTokens / inputTokens) * 100
      : null
  const speed =
    generationMs != null && generationMs > 0 && outputTokens != null && outputTokens > 0
      ? (outputTokens * 1000) / generationMs
      : null
  return {
    cache: Number.isFinite(cache) ? cache : null,
    speed: Number.isFinite(speed) ? speed : null
  }
}

function toolCall(name: string, input: unknown): ContextEntry {
  return {
    kind: 'call',
    label: name,
    text: typeof input === 'string' ? input : (JSON.stringify(input, null, 2) ?? '')
  }
}

export function inspectSessionJournal(
  rows: readonly AgentJournalRenderItem[],
  floor: number
): ContextInspection {
  const { items } = agentSessionCurrentContextRows(rows, [], floor)
  const entries: ContextEntry[] = []
  const boundary = items.findLastIndex(
    ({ body, agentId }) =>
      !agentId &&
      ((body.kind === 'status' && body.harnessSwitch) || isAgentSessionCompactionRow(body))
  )
  let latestUsage
  for (const item of items.slice(boundary + 1)) {
    if (item.agentId) {
      continue
    }
    const { body, shortened } = item
    const used = readAgentJournalTurn(body)?.contextUsage?.used
    if (used) {
      latestUsage = used
    }
    if (body.kind === 'tool-call') {
      entries.push({ ...toolCall(body.name, body.input), truncated: shortened })
      if (body.output) {
        entries.push({
          kind: 'result',
          label: body.name,
          text: body.output.head,
          truncated: body.output.truncated
        })
      }
    }
    if (body.kind !== 'message' || body.role === 'reasoning' || body.command) {
      continue
    }
    for (const block of body.blocks) {
      switch (block.type) {
        case 'text':
          if (block.text) {
            entries.push({
              kind: body.role === 'tool' ? 'result' : body.role,
              text: block.text,
              truncated: shortened
            })
          }
          break
        case 'tool-call':
          entries.push({ ...toolCall(block.name, block.input), truncated: shortened })
          break
        case 'tool-result':
          entries.push({
            kind: 'result',
            text: block.output,
            truncated: Boolean(block.fullOutputItemId || shortened)
          })
          break
        case 'image-ref':
          entries.push({ kind: 'attachment', text: block.path ?? block.alt ?? block.url ?? '' })
          break
      }
    }
  }
  const usage = latestUsage?.kind === 'estimate' ? latestUsage.usage : undefined
  return {
    source: 'journal',
    entries,
    inputTokens: usage && contextTokensFromUsage(usage),
    // Older adapters use zero for both missing cache information and a miss.
    cachedInputTokens:
      usage && (usage.cacheReadInputTokens || usage.cacheCreationInputTokens)
        ? usage.cacheReadInputTokens
        : undefined
  }
}

export function groupContextEntries(entries: readonly ContextEntry[]) {
  const groups = new Map<
    ContextEntry['kind'],
    {
      tokens: number
      estimated: boolean
      entries: (ContextEntry & { position: number; count: number })[]
    }
  >()
  let total = 0
  entries.forEach((entry, index) => {
    let group = groups.get(entry.kind)
    if (!group) {
      group = { tokens: 0, estimated: false, entries: [] }
      groups.set(entry.kind, group)
    }
    const count = entry.tokens ?? estimateTextTokens(entry.text)
    group.estimated ||= entry.tokens == null
    group.tokens += count
    total += count
    group.entries.push({ ...entry, position: index + 1, count })
  })
  return { groups: [...groups].sort((a, b) => b[1].tokens - a[1].tokens), total }
}

function estimateTextTokens(text: string): number {
  let units = 0
  for (const char of text) {
    units += char.charCodeAt(0) < 128 ? 1 : 4
  }
  return Math.ceil(units / 4)
}
