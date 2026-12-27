import type { GiteaIssue, GiteaTimeline } from '../../../../../shared/source-control/gitea-board'

export const stages = ['pending', 'replied', 'retesting', 'done'] as const
export type Stage = (typeof stages)[number]
export type Mark = { stage?: Stage; hidden?: boolean; note?: string; duplicate?: string }
export type Preferences = {
  repos: string[]
  marks: Record<string, Mark>
  days: number[]
  staleDays: number
}
export const defaults: Preferences = { repos: [], marks: {}, days: [1, 2, 3], staleDays: 1 }
const day = 86400000

export function classify(
  issue: GiteaIssue,
  login: string,
  timeline: GiteaTimeline | undefined,
  preferences: Preferences,
  now: number
) {
  const mark = preferences.marks[issue.id] ?? {}
  const labels = issue.labels.map((label) => label.toLowerCase())
  const verified = labels.some((label) => /(?:^|[^a-z])verified$|验证|验收|已验/.test(label))
  const fixed = labels.some((label) => /(?:^|[^a-z])fixed$|修复|已修/.test(label))
  const priority = ['P0', 'P1', 'P2'].find((p) =>
    labels.some((label) => new RegExp(`${p}(?![0-9])`, 'i').test(label))
  )
  const open = issue.state === 'open'
  const automatic: Stage = open
    ? issue.comments
      ? 'replied'
      : 'pending'
    : fixed && !verified
      ? 'retesting'
      : 'done'
  const deadline =
    issue.due ?? (priority ? issue.created + preferences.days[Number(priority[1])] * day : null)
  const mine = timeline?.events.filter((e) => e.actor === login)
  const acted = mine?.some(
    (e) =>
      Math.floor(e.at / 1000) > Math.floor(issue.created / 1000) &&
      ['comment', 'label', 'assignees', 'milestone', 'close', 'reopen'].includes(e.type)
  )
  const known = timeline && !timeline.commentsOnly
  const remaining = deadline === null ? Infinity : deadline - now
  const risk =
    open && known && !acted && remaining < day / 2 ? (remaining < 0 ? 'overdue' : 'soon') : null
  const stale = Boolean(
    open && known && now - (mine?.at(-1)?.at ?? issue.created) >= preferences.staleDays * day
  )
  return {
    issue,
    mark,
    priority,
    stage: mark.stage ?? automatic,
    automatic,
    deadline,
    remaining,
    risk,
    stale
  }
}

export type Card = ReturnType<typeof classify>
