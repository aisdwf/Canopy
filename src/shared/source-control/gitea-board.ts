import type { IssueAction, WorkflowIssue } from './gitea-workflow'

export type GiteaIssue = {
  id: string
  repo: string
  number: number
  title: string
  body: string
  url: string
  state: 'open' | 'closed'
  author: string
  assignees: string[]
  labels: string[]
  labelColors?: Record<string, string>
  comments: number
  created: number
  updated: number
  closedAt: number | null
  due: number | null
}

export type GiteaEvent = {
  type: string
  actor: string
  at: number
  text: string
}

export type GiteaTimeline = { events: GiteaEvent[]; commentsOnly: boolean }
export type GiteaSnapshot = {
  scope: string
  login: string
  issues: GiteaIssue[]
  partial: boolean
}
export type GiteaConnection = { url: string; configured: boolean; saved: boolean }
export type FinchGiteaConnection = { apiBaseUrl: string; login: string; version: string }
export type FinchGiteaResult = {
  data: unknown
  image?: string
  url?: string
  prStatus?: 'created' | 'existing' | 'recovered'
}
export type GiteaBoardApi = {
  preview(url: string): Promise<{ issue: WorkflowIssue; generation: number }>
  previewTimeline(url: string, generation: number): Promise<GiteaTimeline>
  onConnectionChanged(callback: () => void): () => void
  account(): Promise<FinchGiteaConnection>
  finch(version: string, request: unknown): Promise<FinchGiteaResult>
  issue(action: IssueAction, scope?: string): Promise<WorkflowIssue>
  labels(scope: string, id: string): Promise<string[]>
  status(): Promise<GiteaConnection>
  connect(url: string, token: string): Promise<void>
  disconnect(): Promise<void>
  load(): Promise<GiteaSnapshot>
  repos(scope: string): Promise<string[]>
  timeline(scope: string, id: string): Promise<GiteaTimeline>
}
