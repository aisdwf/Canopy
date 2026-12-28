import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const file = () => z.string().min(1).max(4096)
const files = () => z.array(file()).min(1).max(500)

export const SvnOperation = lazyZodSchema(() =>
  z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('status') }),
    z.strictObject({ action: z.literal('diff'), path: file() }),
    z.strictObject({ action: z.literal('add'), paths: files() }),
    z.strictObject({ action: z.literal('update') }),
    z.strictObject({ action: z.literal('revert'), paths: files() }),
    z.strictObject({
      action: z.literal('commit'),
      paths: files(),
      message: z.string().trim().min(1).max(16384)
    })
  ])
)
export type SvnOperation = z.infer<typeof SvnOperation>

export const SvnParams = lazyZodSchema(() =>
  z.strictObject({
    worktree: z.string().min(1),
    expectedPath: z.string().optional(),
    operation: z.union([SvnOperation, z.strictObject({ action: z.literal('detect') })]),
    confirmed: z.literal(true).optional()
  })
)

export type SvnEntry = {
  path: string
  item: string
  props: string
  conflicted: boolean
}

export function canCommit(entry: SvnEntry): boolean {
  return (
    !entry.conflicted &&
    (['modified', 'added', 'deleted', 'replaced'].includes(entry.item) ||
      (entry.item === 'normal' && entry.props === 'modified'))
  )
}

export function canRevert(entry: SvnEntry): boolean {
  return canCommit(entry) || (entry.item === 'missing' && !entry.conflicted)
}

export type SvnStatus = {
  action: 'status'
  directory: string
  url: string
  revision: string
  entries: SvnEntry[]
}

export type SvnResult =
  | SvnStatus
  | { action: 'diff'; path: string; diff: string }
  | { action: 'update' | 'commit' | 'add' | 'revert'; paths: string[]; output: string }
