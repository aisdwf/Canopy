export const harnessTools = ['ls', 'find', 'grep', 'read', 'write', 'edit', 'shell'] as const
export type HarnessTool = (typeof harnessTools)[number]

export function availableHarnessTools(
  tools: HarnessTool[],
  localWorkspace: boolean
): HarnessTool[] {
  return tools.filter((name) => name !== 'shell' || localWorkspace)
}

export type WorkflowTool = 'set_task_stage' | 'get_issue' | 'update_issue' | 'prepare_pr'
export type SessionTool = HarnessTool | WorkflowTool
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
  baseUrl: string
  hasKey: boolean
  tools: HarnessTool[]
}

export type HarnessConfig = { revision: string; models: HarnessModel[] }
export type HarnessInput = Omit<HarnessConfig, 'models'> & {
  models: (HarnessModel & { apiKey?: string })[]
}

export type HarnessCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}
export type HarnessReply = { role: 'assistant'; content: string | null; tool_calls?: HarnessCall[] }
export type HarnessMessage =
  | { role: 'user'; content: string }
  | HarnessReply
  | { role: 'tool'; tool_call_id: string; content: string }

export type HarnessRequest = {
  requestId: string
  revision: string
  modelId: string
  workspace: string
  workflow?: HarnessWorkflow
  branch?: string
  instructions?: { name: string; content: string }
  localWorkspace: boolean
  messages: HarnessMessage[]
}

export type HarnessApi = {
  load: () => Promise<HarnessConfig>
  save: (input: HarnessInput) => Promise<HarnessConfig>
  complete: (request: HarnessRequest) => Promise<HarnessReply>
  shell: (
    request: Pick<HarnessRequest, 'modelId' | 'revision' | 'requestId' | 'workspace'> & {
      command: string
    }
  ) => Promise<string>
  cancel: (requestId: string) => Promise<void>
  onText: (listener: (requestId: string, text: string) => void) => () => void
}
