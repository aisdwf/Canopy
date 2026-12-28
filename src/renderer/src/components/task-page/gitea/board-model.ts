import type { GiteaIssue, GiteaTimeline } from '../../../../../shared/source-control/gitea-board'

export const stages = ['pending', 'replied', 'retesting', 'done'] as const
export type Stage = (typeof stages)[number]
export type Mark = {
  stage?: Stage
  doneAt?: number
  hidden?: boolean
  note?: string
  duplicate?: string
}
export const doneRanges = [7, 14, 30, 90, 0] as const
export type Preferences = {
  repos: string[]
  marks: Record<string, Mark>
  days: number[]
  staleDays: number
  doneLabels: string[]
  showDone: boolean
  doneDays: (typeof doneRanges)[number]
}
export const defaults: Preferences = {
  repos: [],
  marks: {},
  days: [1, 2, 3],
  staleDays: 1,
  doneLabels: ['workflow::verified', 'to be release'],
  showDone: true,
  doneDays: 7
}
const day = 86400000

export function classify(
  issue: GiteaIssue,
  login: string,
  timeline: GiteaTimeline | undefined,
  preferences: Preferences,
  now: number
) {
  const mark = preferences.marks[issue.id] ?? {}
  const labels = issue.labels.map((label) => label.trim().toLowerCase())
  const done =
    preferences.doneLabels.length === 0 ||
    preferences.doneLabels.some((name) => labels.includes(name.toLowerCase()))
  const priority = ['P0', 'P1', 'P2'].find((p) =>
    labels.some((label) => new RegExp(`${p}(?![0-9])`, 'i').test(label))
  )
  const open = issue.state === 'open'
  const automatic: Stage = open
    ? issue.comments
      ? 'replied'
      : 'pending'
    : done
      ? 'done'
      : 'retesting'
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
  const stage = mark.stage ?? automatic
  const doneAt = stage === 'done' ? (mark.doneAt ?? issue.closedAt ?? issue.updated) : null
  return {
    issue,
    mark,
    priority,
    stage,
    doneAt,
    visibleByCompletion:
      doneAt === null ||
      (preferences.showDone &&
        (preferences.doneDays === 0 || doneAt >= now - preferences.doneDays * day)),
    automatic,
    deadline,
    remaining,
    risk,
    stale
  }
}

export type Card = ReturnType<typeof classify>
