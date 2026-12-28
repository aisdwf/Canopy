import { z } from 'zod'
import { lazyZodSchema } from './schema/lazy-zod-schema'
import type { SessionTool } from './harness'

const path = () => z.string().min(1).describe('Workspace-relative path')
const directory = () =>
  z
    .string()
    .min(1)
    .optional()
    .describe(
      'Exact repository directory from the workflow context. Required for multiple repositories.'
    )
const query = () => z.string().min(1).max(2048)
export const toolSchemas = {
  project: lazyZodSchema(() =>
    z
      .strictObject({
        action: z.enum(['list', 'create', 'attach', 'dispatch', 'send', 'result']),
        repoId: z.string().min(1).optional(),
        target: z.string().min(1).optional(),
        name: z.string().trim().min(1).max(120).optional(),
        sessionId: z.string().min(1).optional(),
        message: z.string().trim().min(1).max(12000).optional()
      })
      .describe(
        'list(repoId) refreshes worktrees and child Finch sessions. create(repoId,name) reuses or creates an attached child. attach(target) links a free worktree. dispatch(target,message) starts a child Finch. send(target,sessionId,message) follows up. result(target,sessionId) waits for a reply or approval. Use exact IDs.'
      )
  ),

  svn: lazyZodSchema(() =>
    z
      .strictObject({
        action: z.enum(['status', 'diff', 'add', 'update', 'commit']),
        path: path().optional().describe('For diff only. Exact path from status.'),
        paths: z
          .array(path())
          .min(1)
          .optional()
          .describe('For add or commit only. Exact paths from status.'),
        message: z.string().trim().min(1).optional().describe('For commit only.')
      })
      .describe(
        'Inspect SVN changes. Use this tool for all SVN writes, which require user approval.'
      )
  ),
  set_task_stage: lazyZodSchema(() =>
    z
      .strictObject({ stage: z.enum(['research', 'in-progress', 'manual-verification']) })
      .describe(
        'Update task stage to research, implementation or awaiting manual verification by the user.'
      )
  ),
  get_issue: lazyZodSchema(() =>
    z
      .strictObject({ directory: directory() })
      .describe('Read the attached Gitea issue and its labels.')
  ),
  update_issue: lazyZodSchema(() =>
    z
      .strictObject({
        directory: directory(),
        state: z.enum(['open', 'closed']).optional(),
        comment: z.string().trim().min(1).optional(),
        addLabels: z.array(z.string().min(1)).optional()
      })
      .describe('Apply requested changes to the attached issue in its source repository.')
  ),
  prepare_pr: lazyZodSchema(() =>
    z
      .strictObject({
        directory: directory(),
        target: z.enum(['test', 'main']),
        title: z.string().trim().min(1).max(255),
        body: z.string().trim().min(1),
        files: z
          .array(z.string().min(1))
          .optional()
          .describe(
            'Exact changed paths to stage and commit using the title. Omit for an already committed branch.'
          ),
        dependsOnIssue: z.boolean().optional(),
        closeIssue: z.boolean().optional()
      })
      .describe(
        'When requested, push current task branch and open a Gitea PR. Summarize functional changes briefly. Optionally make PR depend on attached issue and close issue when requested. Never merge.'
      )
  ),
  ls: lazyZodSchema(() =>
    z
      .strictObject({ path: path().optional() })
      .describe('List a directory. Defaults to workspace root.')
  ),
  find: lazyZodSchema(() => z.strictObject({ query: query() }).describe('Find files by name.')),
  grep: lazyZodSchema(() =>
    z
      .strictObject({ query: query(), regex: z.boolean().optional() })
      .describe('Search file contents. Literal text by default.')
  ),
  read: lazyZodSchema(() =>
    z
      .strictObject({ path: path(), offset: z.number().int().nonnegative().optional() })
      .describe('Read text from a zero-based character offset.')
  ),
  write: lazyZodSchema(() =>
    z
      .strictObject({ path: path(), content: z.string() })
      .describe('Create a text file in an existing directory. Use edit for existing files.')
  ),
  edit: lazyZodSchema(() =>
    z
      .strictObject({ path: path(), oldText: z.string().min(1), newText: z.string() })
      .describe('Replace one exact, unique occurrence of oldText.')
  ),
  set_title: lazyZodSchema(() =>
    z
      .strictObject({ title: z.string().trim().min(1).max(120) })
      .describe(
        'Rename the current Finch chat title when the user explicitly asks to set or update it.'
      )
  ),
  shell: lazyZodSchema(() =>
    z
      .strictObject({ command: z.string().min(1) })
      .describe(
        'Run a non-interactive command in the workspace under the current approval policy. When set, CANOPY_TEMP_DIR is the worktree’s temporary output directory.'
      )
  )
} satisfies Record<SessionTool, z.ZodType>
