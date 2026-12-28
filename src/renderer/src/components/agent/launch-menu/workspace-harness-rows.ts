import type { NewTabAgentMenuRow } from '../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import { DEFAULT_HARNESSES } from '../../../../../shared/agent-launch/catalog/harness-agents'

/** Keep the host's available surface, preferring chat where the host offers both. */
export function workspaceHarnessRows(rows: readonly NewTabAgentMenuRow[]): NewTabAgentMenuRow[] {
  const agents = new Set([...DEFAULT_HARNESSES, ...rows.map((row) => row.agent)])
  return [...agents].flatMap((agent): NewTabAgentMenuRow[] => {
    const row = rows.find((entry) => entry.agent === agent && entry.kind !== 'chat-unavailable')
    if (!row) {
      return []
    }
    return row.kind === 'cli' && row.chat && DEFAULT_HARNESSES.includes(agent)
      ? [{ kind: 'chat', agent, executionHostId: row.executionHostId }]
      : [row]
  })
}
