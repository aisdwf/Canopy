import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { z } from 'zod'
import type { Worktree, WorkspaceAttachment } from '../../../../shared/worktree/types'
import { isWorkflowIssue } from '../../../../shared/source-control/gitea-workflow'
import { getWorkspaceAttachments } from '../../../../shared/workspace-attachments/workspace-attachments'
import { appStoreActions } from '@/store/actions'

export const features = ['prompt', 'stage', 'issue', 'pr'] as const
export type Feature = (typeof features)[number]
const enabledSchema = z.array(z.enum(features))
const policySchema = z.object({
  allowed: enabledSchema,
  defaults: enabledSchema,
  instructions: z.string(),
  test: z.string().trim().min(1),
  main: z.string().trim().min(1)
})
export type Policy = z.infer<typeof policySchema>
export type WorkflowTarget = Pick<Worktree, 'repoId' | 'hostId' | 'runtimeOwnerEnvironmentId'> &
  Partial<Pick<Worktree, 'id' | 'instanceId'>>
export type WorkflowDraft = {
  key: string
  policy: Policy
  original: Policy
  enabled: Feature[]
  issues: WorkspaceAttachment[]
  pending?: boolean
}

export function workflowHost(target: WorkflowTarget) {
  return target.runtimeOwnerEnvironmentId
    ? toRuntimeExecutionHostId(target.runtimeOwnerEnvironmentId)
    : (target.hostId ?? 'local')
}
export function openTaskWorkflow(worktree: Worktree) {
  appStoreActions.openModal('edit-meta', {
    worktreeId: worktree.id,
    repoId: worktree.repoId,
    executionHostId: workflowHost(worktree),
    focus: 'workflow'
  })
}
export function repoKey(target: WorkflowTarget) {
  const host = workflowHost(target)
  return `finch:workflow:${JSON.stringify([host, target.repoId])}`
}
function taskKey(target: WorkflowTarget) {
  return `${repoKey(target)}:${target.instanceId || target.id}`
}
function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as unknown
  } catch {
    return null
  }
}
export function workflowDraft(
  target: WorkflowTarget,
  items: readonly WorkspaceAttachment[] = []
): WorkflowDraft {
  const key = repoKey(target)
  const policy = workflowDraftPolicy(key)
  const selected = target.id
    ? (enabledSchema.safeParse(read(taskKey(target))).data ?? policy.defaults)
    : policy.defaults
  return {
    key,
    policy,
    original: policy,
    enabled: selected.filter((item) => policy.allowed.includes(item)),
    issues: items.filter(isWorkflowIssue)
  }
}
export function validateWorkflow(draft: WorkflowDraft) {
  if (draft.pending) {
    return '请先挂载 Issue 或清空输入'
  }
  if (
    !policySchema.safeParse(draft.policy).success ||
    draft.policy.test.trim() === draft.policy.main.trim()
  ) {
    return '请填写不同的提测和正式分支'
  }
  if (JSON.stringify(workflowDraftPolicy(draft.key)) !== JSON.stringify(draft.original)) {
    return '仓库工作流配置已更新，请重新打开'
  }
  return null
}
function workflowDraftPolicy(key: string): Policy {
  return (
    policySchema.safeParse(read(key)).data ?? {
      allowed: ['issue', 'pr'],
      defaults: ['issue', 'pr'],
      instructions: '',
      test: 'test',
      main: 'main'
    }
  )
}
export function saveWorkflow(worktree: Worktree, draft: WorkflowDraft) {
  const error = validateWorkflow(draft)
  if (error) {
    throw new Error(error)
  }
  if (repoKey(worktree) !== draft.key) {
    throw new Error('工作流所属仓库已变更，请重新配置')
  }
  const policy = policySchema.parse(draft.policy)
  const selected = draft.enabled.filter((item) => draft.policy.allowed.includes(item))
  if (features.every((item) => selected.includes(item) === policy.defaults.includes(item))) {
    localStorage.removeItem(taskKey(worktree))
  } else {
    localStorage.setItem(taskKey(worktree), JSON.stringify(selected))
  }
}
export function saveRepoWorkflow(draft: WorkflowDraft) {
  const error = validateWorkflow(draft)
  if (error) {
    throw new Error(error)
  }
  localStorage.setItem(draft.key, JSON.stringify(policySchema.parse(draft.policy)))
}
export async function attachWorkflowIssues(worktree: Worktree, issues: WorkspaceAttachment[]) {
  if (issues.length) {
    const previous = getWorkspaceAttachments(worktree)
    const result = await appStoreActions.updateWorktreeMeta(
      worktree.id,
      {
        linkedItemsBase: previous,
        linkedItems: [
          ...previous,
          ...issues.filter(
            (issue) =>
              !previous.some(
                (item) =>
                  isWorkflowIssue(item) && issue.url?.toLowerCase() === item.url?.toLowerCase()
              )
          )
        ]
      },
      { executionHostId: workflowHost(worktree) }
    )
    if (!result.ok) {
      throw new Error(result.error)
    }
  }
}
