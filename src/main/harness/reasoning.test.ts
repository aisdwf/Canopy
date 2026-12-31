import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parseCompletion } from './completion-response'
import { loadHarnessSession, saveHarnessSession } from './history'
import { providerScope, publicMessage } from './reasoning'
import { responseInput } from './responses'
import { providerMessage } from './system-prompt'

const model = { id: 'profile', model: 'arbitrary', baseUrl: 'https://example.test/v1' }
const scope = providerScope(model)
const call = { id: 'call', type: 'function', function: { name: 'ls', arguments: '{}' } }

function stream(...events: unknown[]) {
  const frames = events.map((event) => `data: ${JSON.stringify(event)}\n\n`)
  return new Response(`${frames.join('')}data: [DONE]\n\n`)
}

it('reassembles signed chat blocks once and keeps private state out of public messages', async () => {
  const summary = { type: 'reasoning.summary', index: 0, summary: 'look' }
  const signed = { type: 'reasoning.text', index: 1, text: 'check', signature: 'first' }
  const encrypted = { type: 'reasoning.encrypted', index: 2, data: 'private' }
  const signedCall = { ...call, extra_content: { google: { thought_signature: 'opaque' } } }
  const events = stream(
    { choices: [{ delta: { reasoning: 'mirror', reasoning_details: [summary, signed] } }] },
    {
      choices: [
        {
          delta: {
            reasoning_details: [{ type: 'reasoning.text', index: 1, signature: 'last' }, encrypted],
            content: 'answer',
            tool_calls: [signedCall]
          }
        }
      ]
    },
    {
      choices: [],
      usage: { completion_tokens: 20, completion_tokens_details: { reasoning_tokens: 12 } }
    }
  )
  let text = ''
  const { snapshot, ...reply } = await parseCompletion(
    events,
    (part) => {
      text += part
    },
    [],
    0,
    scope
  )
  expect(text).toBe('answer')
  expect(snapshot.reasoningTokens).toBe(12)
  expect(publicMessage(reply)).toEqual({
    role: 'assistant',
    content: 'answer',
    tool_calls: [call],
    reasoningText: 'look\n\ncheck'
  })
  expect(providerMessage(reply, scope)).toEqual({
    role: 'assistant',
    content: 'answer',
    tool_calls: [signedCall],
    reasoning_details: [summary, { ...signed, signature: 'firstlast' }, encrypted]
  })
  for (const other of [
    { ...model, model: 'other' },
    { ...model, baseUrl: 'https://example.test/v2' }
  ]) {
    expect(providerMessage(reply, providerScope(other))).toEqual({
      role: 'assistant',
      content: 'answer',
      tool_calls: [call]
    })
  }
})

it('keeps Responses reasoning and tool order without duplicating completed items or exposing encrypted input', async () => {
  const reasoning = {
    type: 'reasoning',
    id: 'rs',
    summary: [{ type: 'summary_text', text: 'visible' }],
    encrypted_content: 'opaque',
    content: [{ type: 'reasoning_text', text: 'private' }]
  }
  const tool = { type: 'function_call', call_id: 'call', id: 'fc', name: 'ls', arguments: '{}' }
  const message = {
    type: 'message',
    phase: 'commentary',
    content: [{ type: 'output_text', text: 'note' }]
  }
  const events = stream(
    { type: 'response.output_item.done', output_index: 0, item: reasoning },
    {
      type: 'response.completed',
      response: { status: 'completed', output: [reasoning, message, tool] }
    }
  )
  const { snapshot: _snapshot, ...reply } = await parseCompletion(
    events,
    () => {},
    [],
    0,
    scope,
    true
  )
  expect(responseInput(reply, scope)).toEqual([
    reasoning,
    { role: 'assistant', content: 'note', phase: 'commentary' },
    tool
  ])
  expect(publicMessage(reply)).toEqual({
    role: 'assistant',
    content: 'note',
    reasoningText: 'visible',
    tool_calls: [call]
  })
})

it('restores encrypted chat history with its own turn and forgets the rewound suffix', async () => {
  const root = await mkdtemp(join(tmpdir(), 'finch-state-'))
  const sessionId = '11111111-2222-3333-4444-555555555555'
  try {
    const { snapshot: _first, ...first } = await parseCompletion(
      Response.json({ choices: [{ message: { reasoning_content: 'keep', content: 'one' } }] }),
      () => {},
      [],
      0,
      scope
    )
    const { snapshot: _second, ...second } = await parseCompletion(
      stream(
        { choices: [{ delta: { reasoning_content: 'summary' } }] },
        { choices: [{ delta: { encrypted_content: 'ciphertext' } }] },
        { choices: [{ delta: { tool_calls: [call] } }] }
      ),
      () => {},
      [],
      0,
      scope
    )
    const summary = await saveHarnessSession(
      {
        sessionId,
        workspace: root,
        worktreeId: 'w',
        executionHostId: 'local',
        permissionMode: 'ask',
        messages: [
          { role: 'user', content: 'first' },
          first,
          { role: 'user', content: 'second' },
          second
        ]
      },
      root
    )
    expect(JSON.stringify(summary)).not.toMatch(/ciphertext|summary|keep/)
    const saved = await loadHarnessSession(sessionId, root)
    if (!saved) {
      throw new Error('Missing saved history')
    }
    expect(providerMessage(saved.messages[3], scope)).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [call],
      encrypted_content: 'ciphertext'
    })
    expect(publicMessage(saved.messages[3])).toEqual({
      role: 'assistant',
      content: null,
      tool_calls: [call],
      reasoningText: 'summary'
    })
    await saveHarnessSession({ ...saved, messages: saved.messages.slice(0, 2) }, root)
    const raw = await readFile(join(root, `${sessionId}.json`), 'utf8')
    expect(raw).not.toMatch(/ciphertext|summary|example.test/)
    const restored = await loadHarnessSession(sessionId, root)
    expect(restored?.messages.map((message) => providerMessage(message, scope))).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'one', reasoning_content: 'keep' }
    ])
  } finally {
    await rm(root, { force: true, recursive: true })
  }
})
