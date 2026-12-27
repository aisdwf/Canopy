import { AGENT_NAME } from '../../../../../shared/app-lifecycle/identity/app-identity'
import type { ContextInspection } from '../../../../../shared/native-chat/context-inspection'

export const previewContext: ContextInspection = {
  source: 'sample',
  inputTokens: 128,
  cachedInputTokens: 96,
  outputTokens: 64,
  generationMs: 2000,
  usage: { usedTokens: 128, windowTokens: 1024, percentage: 12.5, estimated: false, rows: [] },
  entries: [
    {
      kind: 'system',
      text: `You are ${AGENT_NAME}, a coding assistant. Inspect the project before proposing changes.`,
      tokens: 16
    },
    {
      kind: 'instructions',
      label: 'AGENTS.md',
      text: 'Use the existing project scripts. Keep all files inside the workspace.',
      tokens: 14
    },
    {
      kind: 'schema',
      label: 'read_file',
      text: JSON.stringify(
        {
          name: 'read_file',
          parameters: {
            type: 'object',
            properties: { path: { type: 'string' } },
            required: ['path']
          }
        },
        null,
        2
      ),
      tokens: 36
    },
    {
      kind: 'skill',
      label: 'review',
      text: 'Review changes for cross-platform compatibility and verify the build command.',
      tokens: 14
    },
    { kind: 'user', text: 'How do I build this project on Windows?', tokens: 10 },
    { kind: 'assistant', text: 'I’ll check the build script.', tokens: 7 },
    { kind: 'call', label: 'read_file', text: '{"path":"package.json"}', tokens: 8 },
    {
      kind: 'result',
      label: 'read_file',
      text: '{"scripts":{"build":"vite build","preview":"vite preview","dev":"vite"}}',
      tokens: 23
    }
  ]
}
