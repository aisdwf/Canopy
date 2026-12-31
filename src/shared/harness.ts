import type { FinchEvent, FinchToolResult, FinchTurn } from './finch-turn'
import type { AgentSessionRequestSnapshot } from './agent-session/conversation-context/agent-session-context-usage'
import type {
  HarnessPermissionMode,
  HarnessRewind,
  HarnessSessionSummary,
  HarnessStoredSession,
  HarnessTitleSource
} from './harness-history'

export const harnessTools = ['ls', 'find', 'grep', 'read', 'write', 'edit', 'shell'] as const
export type HarnessTool = (typeof harnessTools)[number]

export const harnessProfiles = ['auto', 'qwen38', 'standard'] as const
export const thinkingModes = ['default', 'think', 'nothink'] as const
export const thinkingFormats = ['effort', 'template', 'parameter', 'think', 'command'] as const
export type ThinkingMode = (typeof thinkingModes)[number] | `effort:${string}`
export const reasoningLevelPattern = /^[a-zA-Z0-9_-]{1,48}$/

export function isThinkingMode(value: unknown): value is ThinkingMode {
  return (
    typeof value === 'string' &&
    (thinkingModes.some((mode) => mode === value) ||
      (value.startsWith('effort:') && reasoningLevelPattern.test(value.slice(7))))
  )
}

type ThinkingConfig = Pick<HarnessModel, 'thinking' | 'thinkingFormat' | 'reasoningLevels'>

export function modelThinkingModes(model: ThinkingConfig): readonly ThinkingMode[] {
  const levels =
    model.reasoningLevels ??
    (model.thinkingFormat === 'effort' ? ['low', 'medium', 'high'] : undefined)
  if (!levels) {
    return thinkingModes
  }
  return ['default', ...levels.map((level): ThinkingMode => `effort:${level}`)]
}

export function resolveThinking(model: ThinkingConfig, override?: ThinkingMode): ThinkingMode {
  const modes = modelThinkingModes(model)
  if (override && modes.includes(override)) {
    return override
  }
  return model.thinking && modes.includes(model.thinking) ? model.thinking : 'default'
}

export function usesQwen38(model: Pick<HarnessModel, 'model' | 'profile'>): boolean {
  if (model.profile && model.profile !== 'auto') {
    return model.profile === 'qwen38'
  }
  return /(?:^|[^a-z0-9])qwen[\s./:_-]*3[._-]?8[\s./:_-]*27b(?:$|[^a-z0-9])/i.test(model.model)
}

export const workflowTools = [
  'set_task_stage',
  'search_issues',
  'get_issue',
  'discuss_issue',
  'update_issue',
  'create_issue',
  'commit_and_push',
  'create_pr'
] as const
export type WorkflowTool = (typeof workflowTools)[number]
export type SessionTool = HarnessTool | WorkflowTool | 'svn' | 'set_title' | 'project'
export const sessionTools = [...harnessTools, 'svn', ...workflowTools, 'set_title'] as const

export function availableHarnessTools(
  model: Pick<HarnessModel, 'tools' | 'toolCall'>,
  tools: SessionTool[],
  context: Pick<HarnessRequest, 'localWorkspace' | 'workflow' | 'svnWorkingCopy' | 'project'>
): SessionTool[] {
  if (model.toolCall === false) {
    return []
  }
  const enabled = harnessTools.filter(
    (name) => (model.tools ?? tools).includes(name) && (name !== 'shell' || context.localWorkspace)
  )
  const available: SessionTool[] = [
    ...enabled,
    'set_title',
    ...(context.workflow?.tools ?? []).filter((name) => tools.includes(name))
  ]
  if (context.project && enabled.includes('read')) {
    available.push('project')
  }
  if (context.svnWorkingCopy && enabled.includes('read') && tools.includes('svn')) {
    available.push('svn')
  }
  return available
}
export type HarnessWorkflow = {
  tools: WorkflowTool[]
  instructions?: string
  stage: string
  issues?: string[]
  repositories: {
    directory: string
    branch: string
    repoId: string
    repo?: string
    instanceId?: string
    remote: string
    pr: boolean
    test: string
    main: string
    issues?: string[]
    instructions?: string
  }[]
}

export type HarnessCapabilities = {
  contextWindow?: number
  reasoningLevels?: string[]
  toolCall?: boolean
  vision?: boolean
}

export type HarnessModel = HarnessCapabilities & {
  id: string
  model: string
  displayName?: string
  temperature?: number
  maxTokens?: number
  profile?: (typeof harnessProfiles)[number]
  thinking?: ThinkingMode
  thinkingFormat?: (typeof thinkingFormats)[number]
  baseUrl: string
  hasKey: boolean
  tools?: HarnessTool[]
}

export type HarnessConfig = {
  defaultPermission?: HarnessPermissionMode
  crossProjectWrites?: boolean
  revision: string
  models: HarnessModel[]
  tools: SessionTool[]
}
export type HarnessGateway = { baseUrl: string; apiKey?: string; keySourceId?: string }
export type HarnessCatalog =
  | { models: string[]; capabilities: Record<string, HarnessCapabilities> }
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

export function endpoint(baseUrl: string): string {
  const base = harnessBaseUrl(baseUrl)
  if (!base) {
    throw new Error('Enter an HTTP(S) base URL without credentials, query or fragment')
  }
  return `${base}/chat/completions`
}

export type HarnessProvider = Omit<HarnessModel, 'hasKey'> & { apiKey?: string }

export type HarnessInput = Omit<HarnessConfig, 'models'> & {
  models: (HarnessModel & HarnessGateway)[]
}

export type HarnessCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
export type HarnessReply = { role: 'assistant'; content: string | null; tool_calls?: HarnessCall[] }
export type HarnessPhase = 'reasoning' | 'text' | 'arguments'
export type HarnessSnapshot = AgentSessionRequestSnapshot & {
  windowTokens?: number
  firstTokenMs?: number
  decode?: Record<HarnessPhase, number>
}
export type HarnessCompletion = HarnessReply & { snapshot: HarnessSnapshot }
export type HarnessMessage =
  | { role: 'user'; content: string; images?: string[] }
  | HarnessReply
  | { role: 'tool'; tool_call_id: string; content: string }

export type HarnessProject = {
  groups: { name: string; description?: string; instructions?: string }[]
  sessionId: string
  repoId: string
  repositories: { repoId: string; name: string; path: string; kind: string }[]
  worktrees: {
    repoId: string
    target: string
    branch: string
    relation: 'baseline' | 'parent' | 'child'
  }[]
}

export type HarnessRequest = {
  project?: HarnessProject
  requestId: string
  thinking?: ThinkingMode
  finishWithResults?: boolean
  summarizeTitle?: boolean | 'worktree'
  revision: string
  modelId: string
  workspace: string
  svnWorkingCopy?: boolean
  workflow?: HarnessWorkflow
  issueImage?: string
  branch?: string
  instructions?: { name: string; content: string }
  localWorkspace: boolean
  messages: HarnessMessage[]
}

export type HarnessApi = {
  load: () => Promise<HarnessConfig>
  listModels: (gateway: HarnessGateway & { revision: string }) => Promise<HarnessCatalog>
  save: (input: HarnessInput) => Promise<HarnessConfig>
  runTurn: (request: FinchTurn) => Promise<string>
  onTurn: (listener: (requestId: string, event: FinchEvent) => void) => () => void
  toolResult: (requestId: string, sequence: number, result: FinchToolResult) => Promise<void>
  complete: (request: HarnessRequest) => Promise<HarnessCompletion>
  shell: (
    request: Pick<HarnessRequest, 'modelId' | 'revision' | 'requestId' | 'workspace'> & {
      command: string
      protectedPaths?: string[]
    }
  ) => Promise<string>
  cancel: (requestId: string) => Promise<void>
  onText: (listener: (requestId: string, text: string, phase?: HarnessPhase) => void) => () => void
  listSessions: (scopePaths?: readonly string[]) => Promise<HarnessSessionSummary[]>
  loadSession: (sessionId: string) => Promise<HarnessStoredSession | null>
  beginRewind: (input: HarnessRewind) => Promise<{ token: string; paths: string[] }>
  finishRewind: (token: string, commit: boolean) => Promise<HarnessSessionSummary | null>
  renameSession: (
    sessionId: string,
    title: string,
    source?: HarnessTitleSource,
    historyRevision?: string
  ) => Promise<HarnessSessionSummary | null>
  deleteSession: (sessionId: string, historyRevision: string) => Promise<boolean>
}
