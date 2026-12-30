import type { HarnessMessage, HarnessSnapshot } from '../../../../../shared/harness'
import type { HarnessStep } from '../../../../../shared/harness-history'
import { messageEntries } from '../../../../../shared/harness-entries'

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
