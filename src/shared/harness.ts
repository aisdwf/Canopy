import type { AgentSessionRequestSnapshot } from './agent-session/conversation-context/agent-session-context-usage'
import type {
  HarnessSessionSaveInput,
  HarnessSessionSummary,
  HarnessStoredSession,
  HarnessTitleSource
} from './harness-history'

export const harnessTools = ['ls', 'find', 'grep', 'read', 'write', 'edit', 'shell'] as const
export type HarnessTool = (typeof harnessTools)[number]

export const harnessProfiles = ['auto', 'qwen38', 'standard'] as const
export const thinkingModes = ['default', 'think', 'nothink'] as const
export const thinkingFormats = ['template', 'parameter', 'think', 'command'] as const
export type ThinkingMode = (typeof thinkingModes)[number]

export function usesQwen38(model: Pick<HarnessModel, 'model' | 'profile'>): boolean {
  if (model.profile && model.profile !== 'auto') {
    return model.profile === 'qwen38'
  }
  return /(?:^|[^a-z0-9])qwen[\s./:_-]*3[._-]?8[\s./:_-]*27b(?:$|[^a-z0-9])/i.test(model.model)
}

export function availableHarnessTools(
  tools: HarnessTool[],
  localWorkspace: boolean
): HarnessTool[] {
  return tools.filter((name) => name !== 'shell' || localWorkspace)
}

export type WorkflowTool = 'set_task_stage' | 'get_issue' | 'update_issue' | 'prepare_pr'
export type SessionTool = HarnessTool | WorkflowTool | 'svn' | 'set_title'
export type HarnessWorkflow = {
  tools: WorkflowTool[]
  instructions?: string
  stage: string
  issue?: string
  repositories: {
    directory: string
    branch: string
    repoId: string
    instanceId?: string
    remote: string
    pr: boolean
    test: string
    main: string
    issue?: string
    instructions?: string
  }[]
}

export type HarnessModel = {
  id: string
  model: string
  displayName?: string
  temperature?: number
  maxTokens?: number
  contextWindow?: number
  profile?: (typeof harnessProfiles)[number]
  thinking?: ThinkingMode
  thinkingFormat?: (typeof thinkingFormats)[number]
  baseUrl: string
  hasKey: boolean
  tools: HarnessTool[]
}

export type HarnessConfig = { revision: string; models: HarnessModel[] }
export type HarnessGateway = { baseUrl: string; apiKey?: string; keySourceId?: string }
export type HarnessCatalog =
  | { models: string[]; contextWindows?: Record<string, number> }
  | {
      error: 'invalidUrl' | 'credentials' | 'network' | 'format' | 'timeout' | 'http'
      status?: number
    }

export function harnessBaseUrl(input: string): string | undefined {
  const url = URL.parse(input)
  if (
    !url ||
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.includes('?') ||
    url.href.includes('#')
  ) {
    return undefined
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')
  return url.origin + path
}

export type HarnessInput = Omit<HarnessConfig, 'models'> & {
  models: (HarnessModel & HarnessGateway)[]
}

export type HarnessCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
export type HarnessReply = { role: 'assistant'; content: string | null; tool_calls?: HarnessCall[] }
export type HarnessSnapshot = AgentSessionRequestSnapshot & { windowTokens?: number }
export type HarnessCompletion = HarnessReply & { snapshot: HarnessSnapshot }
export type HarnessMessage =
  | { role: 'user'; content: string }
  | HarnessReply
  | { role: 'tool'; tool_call_id: string; content: string }

export type HarnessRequest = {
  requestId: string
  thinking?: ThinkingMode
  finishWithResults?: boolean
  revision: string
  modelId: string
  workspace: string
  svnWorkingCopy?: boolean
  workflow?: HarnessWorkflow
  branch?: string
  instructions?: { name: string; content: string }
  localWorkspace: boolean
  messages: HarnessMessage[]
}

export type HarnessApi = {
  load: () => Promise<HarnessConfig>
  listModels: (gateway: HarnessGateway & { revision: string }) => Promise<HarnessCatalog>
  save: (input: HarnessInput) => Promise<HarnessConfig>
  complete: (request: HarnessRequest) => Promise<HarnessCompletion>
  shell: (
    request: Pick<HarnessRequest, 'modelId' | 'revision' | 'requestId' | 'workspace'> & {
      command: string
    }
  ) => Promise<string>
  cancel: (requestId: string) => Promise<void>
  onText: (listener: (requestId: string, text: string) => void) => () => void
  listSessions: (scopePaths?: readonly string[]) => Promise<HarnessSessionSummary[]>
  loadSession: (sessionId: string) => Promise<HarnessStoredSession | null>
  saveSession: (input: HarnessSessionSaveInput) => Promise<HarnessSessionSummary | null>
  renameSession: (
    sessionId: string,
    title: string,
    source?: HarnessTitleSource
  ) => Promise<HarnessSessionSummary | null>
  deleteSession: (sessionId: string) => Promise<boolean>
}
