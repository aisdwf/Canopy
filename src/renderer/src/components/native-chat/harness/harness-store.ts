import type { FinchEvent } from '../../../../../shared/finch-turn'
import { createStore } from 'zustand/vanilla'
import type {
  HarnessMessage,
  HarnessPhase,
  HarnessSnapshot,
  ThinkingMode
} from '../../../../../shared/harness'
import type {
  HarnessStep,
  HarnessPermissionMode,
  HarnessTitleSource
} from '../../../../../shared/harness-history'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import type { HarnessChange } from './harness-rewind'
export type LivePhase = {
  phase: HarnessPhase | 'prepare' | 'waiting' | 'tool' | 'approval'
  startedAt: number
  tool?: string
}

export type ApprovalDetails = { title: string; rows: [string, string][] }
type Session = {
  title?: string
  titleSource?: HarnessTitleSource
  steps: HarnessStep[]
  live?: LivePhase
  modelId?: string
  thinking?: ThinkingMode
  permissionMode: HarnessPermissionMode
  changes: HarnessChange[]
  rewinding?: boolean
  hydrationFailed?: boolean
  hydrating?: boolean
  hydrated?: boolean
  historyRevision?: string
  epoch: number
  messages: HarnessMessage[]
  snapshot?: HarnessSnapshot
  timings: NativeChatMessage['responseTiming'][]
  partialReasoning?: string
  partial: string
  error: string
  turnStartedAt?: number
  running?: AbortController
  activeTool?: string
  approval?: { description: string; details?: ApprovalDetails; answer: (accepted: boolean) => void }
}

export function createHarnessSession() {
  return createStore<Session>(() => ({
    permissionMode: 'ask',
    messages: [],
    steps: [],
    timings: [],
    changes: [],
    epoch: 0,
    partial: '',
    error: ''
  }))
}
export type SessionStore = ReturnType<typeof createHarnessSession>

export function appendFinchDelta(
  store: SessionStore,
  event: Extract<FinchEvent, { type: 'delta' | 'reasoning' }>
) {
  if (event.type === 'reasoning') {
    store.setState((state) => ({ partialReasoning: (state.partialReasoning ?? '') + event.text }))
    return
  }
  store.setState((state) => ({
    partial: state.partial + event.text,
    live:
      event.phase && event.phase !== state.live?.phase
        ? { phase: event.phase, startedAt: performance.now() }
        : state.live
  }))
}

export function requestApproval(
  store: SessionStore,
  description: string,
  details?: ApprovalDetails
): Promise<boolean> {
  return new Promise((resolve) => {
    const answer = (accepted: boolean): void => {
      store.setState({ approval: undefined })
      resolve(accepted)
    }
    store.setState({ approval: { description, details, answer } })
  })
}
