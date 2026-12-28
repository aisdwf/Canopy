import { expect, test } from 'vitest'
import type { GiteaIssue, GiteaSnapshot } from '../../shared/source-control/gitea-board'
import { planGiteaReminders, reminderState, type ReminderState } from './gitea-reminders'

const start = Date.UTC(2026, 0, 1)
const day = 86_400_000
function issue(number: number): GiteaIssue {
  return {
    id: `org/app#${number}`,
    number,
    repo: 'org/app',
    title: 'Review',
    body: '',
    url: `https://example.test/org/app/issues/${number}`,
    state: 'open',
    author: 'alice',
    assignees: ['Bob'],
    created: start,
    updated: start,
    closedAt: null,
    due: null,
    labels: [],
    comments: 0
  }
}

test('a reminder survives restart and a partial poll without repeating until a new deadline or inactive period', () => {
  const snapshot: GiteaSnapshot = { scope: 'host/bob', login: 'bob', issues: [], partial: false }
  let saved: ReminderState | null = null
  function poll(now: number, rules = {}) {
    const plan = planGiteaReminders(snapshot, saved, rules, now)
    if (!plan) {
      return null
    }
    saved = reminderState.parse(JSON.parse(JSON.stringify(plan.state)))
    return plan.reminders.map((item) => item.reason)
  }
  expect(poll(start)).toEqual([])
  const task = issue(15)
  snapshot.issues.push(task)
  expect(poll(start)).toEqual(['assigned'])
  snapshot.partial = true
  expect(poll(start + day)).toBeNull()
  snapshot.partial = false
  expect(poll(start + day)).toEqual([])
  const rules = { [task.id]: { days: 2, remindAt: new Date(start + 3 * day).toISOString() } }
  expect(poll(start + 2 * day, rules)).toEqual([])
  expect(poll(start + 3 * day, rules)).toEqual(['scheduled'])
  expect(poll(start + 4 * day, rules)).toEqual([])
  task.updated = start + 5 * day
  expect(poll(task.updated, rules)).toEqual([])
  expect(poll(start + 7 * day, rules)).toEqual(['inactive'])
  expect(poll(start + 20 * day, rules)).toEqual([])
  task.state = 'closed'
  expect(poll(start + 21 * day, rules)).toEqual([])
  task.state = 'open'
  expect(poll(start + 22 * day, { [task.id]: { muted: true } })).toEqual([])
})

test('a burst of assignments only records deliveries in the current batch', () => {
  const issues = Array.from({ length: 26 }, (_, index) => issue(index + 1))
  const snapshot: GiteaSnapshot = { scope: 'host/bob', login: 'bob', issues, partial: false }
  const first = planGiteaReminders(snapshot, { scope: snapshot.scope, assigned: {} }, {}, start)!
  expect(first.reminders).toHaveLength(25)
  const second = planGiteaReminders(snapshot, first.state, {}, start)!
  expect(second.reminders.map((item) => item.issue.id)).toEqual(['org/app#26'])
  expect(planGiteaReminders(snapshot, second.state, {}, start)?.reminders).toEqual([])
})
