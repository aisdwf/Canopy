import type { ContextEntry } from './agent-session/conversation-context/agent-session-context-usage'
import type { HarnessMessage } from './harness'

export function messageEntries(messages: readonly HarnessMessage[]): ContextEntry[] {
  const entries: ContextEntry[] = []
  const names = new Map<string, string>()
  for (const message of messages) {
    if (message.role === 'tool') {
      entries.push({
        kind: 'result',
        label: names.get(message.tool_call_id),
        text: message.content,
        truncated: message.content.endsWith('[truncated]')
      })
      continue
    }
    if (message.role === 'user' && message.images?.length) {
      entries.push({
        kind: 'user',
        text: message.content,
        label: `Images: ${message.images.length}`
      })
    } else if (message.content) {
      entries.push({ kind: message.role, text: message.content })
    }
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) {
        names.set(call.id, call.function.name)
        entries.push({ kind: 'call', label: call.function.name, text: call.function.arguments })
      }
    }
  }
  return entries
}
