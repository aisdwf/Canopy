import type { HarnessMessage, HarnessSnapshot } from '../../../../../shared/harness'
import type { HarnessStep, HarnessHeader } from '../../../../../shared/harness-history'
import { messageEntries } from '../../../../../shared/harness-entries'

export function observedRequest(
  snapshot: HarnessSnapshot,
  steps: HarnessStep[],
  prompt: HarnessMessage
) {
  const { entries, ...usage } = snapshot
  const header: HarnessHeader = []
  for (const { kind, label, text } of entries) {
    if (kind !== 'system' && kind !== 'instructions' && kind !== 'schema') {
      break
    }
    header.push({ kind, label, text })
  }
  const previous = steps.findLast((step) => step.header)?.header
  const same =
    previous?.length === header.length &&
    previous.every(
      (entry, i) =>
        entry.kind === header[i].kind &&
        entry.text === header[i].text &&
        entry.label === header[i].label
    )
  const user = entries.findLast((entry) => entry.kind === 'user')?.text
  return {
    ...usage,
    header: same ? undefined : header,
    userOverride: user !== prompt.content ? user : undefined
  }
}

export function requestSnapshot(
  steps: HarnessStep[],
  messages: HarnessMessage[],
  index: number
): HarnessSnapshot {
  const step = steps[index]
  const header = steps.slice(0, index + 1).findLast((row) => row.header)?.header ?? []
  const history = messages.slice(0, step.end)
  if (step.userOverride != null && history[step.turn]?.role === 'user') {
    history[step.turn] = { role: 'user', content: step.userOverride }
  }
  const { inputTokens, outputTokens, cachedInputTokens, windowTokens, generationMs } = step
  return {
    entries: [...header, ...messageEntries(history)],
    inputTokens,
    outputTokens,
    cachedInputTokens,
    windowTokens,
    generationMs
  }
}

export function stepDuration(step: HarnessStep) {
  return (
    step.preparationMs + step.elapsedMs + step.tools.reduce((sum, tool) => sum + tool.elapsedMs, 0)
  )
}
