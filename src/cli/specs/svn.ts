import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

const common = [...CLI_GLOBAL_FLAGS, 'worktree']
const notes = [
  'Open a working copy with canopy repo add --kind folder --path <directory>. The local default is the workspace containing cwd. For a remote runtime, pass --environment and --worktree.',
  'Use workspace-relative paths from svn status. Repeat --file for multiple selections. Writes require explicit approval and --yes.'
]

export const SVN_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['svn', 'status'],
    summary: 'List SVN working copy changes',
    rootHelp: {
      section: 'Files',
      summary: 'Inspect SVN changes, preview diffs, add, update and commit'
    },
    usage: 'canopy svn status [--worktree <selector>] [--json]',
    allowedFlags: common,
    notes
  },
  {
    path: ['svn', 'diff'],
    summary: 'Preview a working copy change against BASE',
    usage: 'canopy svn diff --file <path> [--worktree <selector>] [--json]',
    allowedFlags: [...common, 'file'],
    positionalArgs: ['file'],
    notes
  },
  {
    path: ['svn', 'update'],
    summary: 'Update this working copy, postponing conflicts and skipping externals',
    usage: 'canopy svn update --yes [--worktree <selector>] [--json]',
    allowedFlags: [...common, 'yes'],
    destructive: true,
    notes
  },
  {
    path: ['svn', 'add'],
    summary: 'Schedule selected paths for addition without recursion',
    usage: 'canopy svn add --file <path>... --yes [--worktree <selector>] [--json]',
    allowedFlags: [...common, 'file', 'yes'],
    repeatableFlags: ['file'],
    destructive: true,
    notes
  },
  {
    path: ['svn', 'commit'],
    summary: 'Commit only selected SVN changes',
    usage:
      'canopy svn commit --file <path>... --message <message> --yes [--worktree <selector>] [--json]',
    allowedFlags: [...common, 'file', 'message', 'yes'],
    repeatableFlags: ['file'],
    destructive: true,
    notes
  }
]
