import type { HarnessMessage, ThinkingMode } from './harness'

export const HARNESS_SESSIONS_CHANGED_EVENT = 'canopy:harness-sessions-changed'

export const HARNESS_PERMISSION_MODES = ['ask', 'auto', 'full-access'] as const
export type HarnessPermissionMode = (typeof HARNESS_PERMISSION_MODES)[number]

export const HARNESS_TITLE_SOURCES = ['auto', 'model', 'user', 'agent'] as const
export type HarnessTitleSource = (typeof HARNESS_TITLE_SOURCES)[number]

export type HarnessMessageTiming = {
  elapsedMs: number
  tokensPerSecond: number | null
  finishedAt?: number
}

const HARNESS_SESSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isValidHarnessSessionId(value: string): boolean {
  return HARNESS_SESSION_ID_PATTERN.test(value)
}

export type HarnessSessionPreviewMessage = {
  role: 'user' | 'assistant' | 'tool'
  text: string
}

export type HarnessSessionSummary = {
  sessionId: string
  title: string
  titleSource?: HarnessTitleSource
  workspace: string
  worktreeId: string
  executionHostId: string
  branch?: string
  modelName?: string
  createdAt: string
  updatedAt: string
  messageCount: number
  previewMessages: HarnessSessionPreviewMessage[]
}

export type HarnessStoredSession = HarnessSessionSummary & {
  version: 1
  modelId?: string
  thinking?: ThinkingMode
  permissionMode: HarnessPermissionMode
  messages: HarnessMessage[]
  timings?: (HarnessMessageTiming | null)[]
}

export type HarnessSessionSaveInput = {
  sessionId: string
  title?: string
  titleSource?: HarnessTitleSource
  workspace: string
  worktreeId: string
  executionHostId: string
  branch?: string
  modelId?: string
  modelName?: string
  thinking?: ThinkingMode
  permissionMode: HarnessPermissionMode
  messages: HarnessMessage[]
  timings?: (HarnessMessageTiming | null)[]
}

const MAX_TITLE_LENGTH = 120
const MAX_PREVIEW_TEXT_LENGTH = 240
const MAX_PREVIEW_MESSAGES = 4

function compactText(value: string, maxLength: number): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized.length <= maxLength) {
    return normalized
  }
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`
}

export function normalizeHarnessSessionTitle(value: string): string {
  return compactText(value.replace(/^["'“”‘’]+|["'“”‘’]+$/g, ''), MAX_TITLE_LENGTH)
}

export function deriveHarnessSessionTitle(messages: readonly HarnessMessage[]): string {
  const firstUser = messages.find((message) => message.role === 'user' && message.content.trim())
  if (firstUser && firstUser.role === 'user') {
    return compactText(firstUser.content, MAX_TITLE_LENGTH)
  }
  return 'Finch'
}

export function deriveHarnessPreviewMessages(
  messages: readonly HarnessMessage[]
): HarnessSessionPreviewMessage[] {
  const preview: HarnessSessionPreviewMessage[] = []
  for (
    let index = messages.length - 1;
    index >= 0 && preview.length < MAX_PREVIEW_MESSAGES;
    index--
  ) {
    const message = messages[index]
    if (message.role === 'user' && message.content.trim()) {
      preview.push({ role: 'user', text: compactText(message.content, MAX_PREVIEW_TEXT_LENGTH) })
    } else if (message.role === 'assistant' && message.content?.trim()) {
      preview.push({
        role: 'assistant',
        text: compactText(message.content, MAX_PREVIEW_TEXT_LENGTH)
      })
    }
  }
  return preview.toReversed()
}
