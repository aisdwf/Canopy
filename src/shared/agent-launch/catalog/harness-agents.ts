import type { GlobalSettings } from '../../settings/global-settings-types'
import type { TuiAgent } from './tui-agent'
import { isTuiAgent } from './tui-agent-config'

export const DEFAULT_HARNESSES: readonly TuiAgent[] = [
  'claude',
  'codex',
  'opencode2',
  'antigravity'
]

/** The picker needs only IDs from a remote host, never its command paths. */
export function configuredHarnesses(
  commands: GlobalSettings['agentCmdOverrides'] | undefined
): TuiAgent[] {
  return Object.keys(commands ?? {})
    .filter(isTuiAgent)
    .filter((agent) => typeof commands?.[agent] === 'string' && commands[agent].trim())
}

export function harnessMenuAgents(configured: readonly TuiAgent[], current?: TuiAgent) {
  const agents = new Set([...DEFAULT_HARNESSES, ...configured])
  if (current) {
    agents.add(current)
  }
  return (agent: TuiAgent): boolean => agents.has(agent)
}
