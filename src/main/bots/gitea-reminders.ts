import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { GiteaIssue, GiteaSnapshot } from '../../shared/source-control/gitea-board'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import type { WorktreeMeta } from '../../shared/worktree/meta-types'

const BATCH_LIMIT = 25
const DAY = 86_400_000
export const reminderRules = lazyZodSchema(() =>
  z.record(
    z.string(),
    z.object({
      days: z.number().positive().optional(),
      muted: z.boolean().optional(),
      remindAt: z.iso.datetime({ offset: true }).optional()
    })
  )
)
export const reminderState = lazyZodSchema(() =>
  z.object({
    scope: z.string(),
    assigned: z.record(
      z.string(),
      z.object({
        updated: z.number(),
        notified: z.boolean(),
        remindedAt: z.string().optional()
      })
    )
  })
)
export type ReminderState = z.infer<typeof reminderState>
export type Reminder = { issue: GiteaIssue; reason: 'assigned' | 'inactive' | 'scheduled' }

export function planGiteaReminders(
  snapshot: GiteaSnapshot,
  previous: ReminderState | null,
  rules: z.infer<typeof reminderRules>,
  now: number
) {
  if (snapshot.partial) {
    return null
  }
  const baseline = previous?.scope === snapshot.scope ? previous.assigned : null
  const state: ReminderState = { scope: snapshot.scope, assigned: {} }
  const reminders: Reminder[] = []
  for (const issue of snapshot.issues) {
    if (
      issue.state !== 'open' ||
      !issue.assignees.some((name) => name.toLowerCase() === snapshot.login.toLowerCase())
    ) {
      continue
    }
    const prior = baseline?.[issue.id]
    const rule = rules[issue.id]
    const next: ReminderState['assigned'][string] = {
      updated: issue.updated,
      notified: prior?.updated === issue.updated && prior.notified,
      remindedAt: prior?.remindedAt
    }
    state.assigned[issue.id] = next
    if (!baseline || rule?.muted) {
      continue
    }
    const inactive = now - issue.updated >= (rule?.days ?? 7) * DAY
    let reason: Reminder['reason']
    if (rule?.remindAt && rule.remindAt !== prior?.remindedAt) {
      if (Date.parse(rule.remindAt) > now) {
        continue
      }
      next.remindedAt = rule.remindAt
      reason = 'scheduled'
    } else if (!prior) {
      reason = 'assigned'
    } else if (!next.notified && inactive) {
      reason = 'inactive'
    } else {
      continue
    }
    // Deferred assignments must still look new on the next successful poll.
    if (reminders.length >= BATCH_LIMIT) {
      if (prior) {
        state.assigned[issue.id] = prior
      } else {
        delete state.assigned[issue.id]
      }
      continue
    }
    next.notified = reason !== 'assigned' || inactive
    reminders.push({ issue, reason })
  }
  return { state, reminders }
}

type LinkedWorkspace = WorktreeMeta | FolderWorkspace

export function reminderDetails(reminders: Reminder[], workspaces: readonly LinkedWorkspace[]) {
  const byUrl = new Map<string, LinkedWorkspace[]>()
  for (const workspace of workspaces) {
    if (workspace.isArchived) {
      continue
    }
    for (const item of workspace.linkedItems ?? []) {
      if (item.provider !== 'gitea' || item.type !== 'issue' || !item.url) {
        continue
      }
      const linked = byUrl.get(item.url) ?? []
      linked.push(workspace)
      byUrl.set(item.url, linked)
    }
  }
  return reminders.map(({ issue, reason }) => ({
    reason,
    id: issue.id,
    title: issue.title.slice(0, 200),
    url: issue.url,
    updated: new Date(issue.updated).toISOString(),
    workspaces: byUrl.get(issue.url)?.map((workspace) => ({
      name: 'displayName' in workspace ? workspace.displayName : workspace.name,
      lastActivity: workspace.lastActivityAt
        ? new Date(workspace.lastActivityAt).toISOString()
        : null,
      pullRequest: 'linkedGiteaPR' in workspace ? workspace.linkedGiteaPR : undefined
    }))
  }))
}
