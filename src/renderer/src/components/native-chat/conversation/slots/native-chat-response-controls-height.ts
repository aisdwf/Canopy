// Every assistant response draws its action row in flow (`mt-2` + `h-5`) under its words.

import {
  type NativeChatRowTypography,
  NATIVE_CHAT_ONE_LINE_ROW_PX,
  NATIVE_CHAT_ROW_GAP_PX,
  nativeChatRowContentMetrics,
  nativeChatRowHeightWithControls
} from '../../viewport/virtualization/native-chat-row-height-estimate'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'

/** Whether the row draws response controls, as far as its estimate can tell without its words. */
function slotHoldsControls(
  slot: NativeChatMessageSlot,
  typography: NativeChatRowTypography | undefined
): boolean {
  if (slot.receipt !== undefined || slot.activeTurnIsWorking) {
    return false
  }
  // Outside a turn every worded response holds its own, unless the agent's next step follows.
  return (
    slot.endsResponse ??
    (slot.continuesTurn !== true &&
      nativeChatRowContentMetrics(slot.message, typography).textLines > 0)
  )
}

/** Charge the action row to the estimate of each agent row that holds it. Runs after
 *  `endsResponse` and `continuesTurn` are known. */
export function chargeNativeChatResponseControls(
  drawn: readonly NativeChatTranscriptSlot[],
  {
    typography,
    expandedTurnKeys,
    inSubagentSheet,
    unfoldBotUpdates
  }: NativeChatTranscriptSlotsInput
): void {
  const tails = new Map<string, NativeChatMessageSlot>()
  for (const slot of drawn) {
    if (slot.kind !== 'message' || !slot.drawsMessage || slot.activeTurnIsWorking) {
      continue
    }
    if (
      !inSubagentSheet &&
      slot.message.role === 'assistant' &&
      slotHoldsControls(slot, typography)
    ) {
      slot.estimatedHeight = nativeChatRowHeightWithControls(slot.estimatedHeight, typography)
    }
    if (!unfoldBotUpdates && slot.turnFolds && slot.turnKey && expandedTurnKeys.has(slot.turnKey)) {
      tails.set(slot.turnKey, slot)
    }
  }
  // Allow closing at the answer or, in a tool-only turn, just after the last step.
  for (const slot of tails.values()) {
    slot.workBoundary = slot.endsResponse ? 'before-answer' : 'after-work'
    slot.estimatedHeight +=
      (NATIVE_CHAT_ONE_LINE_ROW_PX + NATIVE_CHAT_ROW_GAP_PX) * (typography?.spacingScale ?? 1)
  }
}
