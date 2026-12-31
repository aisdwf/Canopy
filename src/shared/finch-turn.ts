import type {
  HarnessCall,
  HarnessMessage,
  HarnessPhase,
  HarnessRequest,
  HarnessSnapshot
} from './harness'
import type { HarnessMessageTiming, HarnessSessionSaveInput, HarnessStep } from './harness-history'

export const finchResultLimit = 12000

export type FinchTurn = Omit<
  HarnessRequest,
  'messages' | 'finishWithResults' | 'summarizeTitle'
> & {
  session: HarnessSessionSaveInput
}

export type FinchToolResult = {
  content: string
  status: 'ok' | 'denied' | 'error' | 'cancelled'
  approvalMs: number
  issueImage?: string
  stage?: string
  project?: HarnessRequest['project']
}

export type FinchEvent =
  | { type: 'started' }
  | { type: 'waiting' }
  | { type: 'reasoning'; text: string }
  | { type: 'delta'; text: string; phase?: HarnessPhase }
  | { type: 'tool'; sequence: number; call: HarnessCall; vision: boolean }
  | {
      type: 'step'
      step: HarnessStep
      message?: HarnessMessage
      snapshot?: HarnessSnapshot
      timing?: HarnessMessageTiming
    }
  | { type: 'result'; step: HarnessStep; message: HarnessMessage }
