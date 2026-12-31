import { z } from 'zod'
import type { WorkspaceAttachment } from '../../../../../shared/worktree/types'

export const worktreeTypes = ['feature', 'bugfix', 'hotfix', 'refactor', 'docs', 'test', 'chore']
export const prefixSchema = z.record(z.string(), z.string().regex(/^[a-z]{1,16}$/))

export function prefixStorageKey(server: string) {
  return `gitea-worktree-prefixes:${server.replace(/\/+$/, '')}`
}

export function summarySlug(value: string) {
  return value
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export function suggestedSummary(title: string) {
  return Array.from(summarySlug(title)).slice(0, 48).join('').replace(/-$/, '')
}

export function issuePrefix(issue: WorkspaceAttachment) {
  const repo = issue.identifier?.split('#')[0]?.toLowerCase()
  if (!repo || !issue.url || !issue.number) {
    return ''
  }
  const server = issue.url.replace(/\/[^/]+\/[^/]+\/issues\/\d+\/?$/i, '')
  let prefix: string | undefined
  try {
    const raw = localStorage.getItem(prefixStorageKey(server))
    prefix = raw ? prefixSchema.parse(JSON.parse(raw))[repo] : undefined
  } catch {
    // Unavailable local preferences still allow a fully qualified source.
  }
  return `${prefix || summarySlug(repo)}${issue.number}-`
}
