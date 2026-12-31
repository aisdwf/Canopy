import { randomUUID } from 'node:crypto'
import { mkdir, realpath, lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { lock } from '../../shared/filesystem/file-lock'
import { errorMessage } from '../../shared/errors/error-message'
import { localImages, localWorkspace } from './finch-local-workspace'
import { runFinchShell } from './finch-process'
import { executeFinchTool } from '../../shared/finch-tools'
import { readProjectInstructions } from '../../shared/finch-workspace'
import {
  endpoint,
  harnessTools,
  reasoningLevelPattern,
  availableHarnessTools,
  type SessionTool
} from '../../shared/harness'
import type { FinchToolResult } from '../../shared/finch-turn'
import { isValidHarnessSessionId, type HarnessSessionSaveInput } from '../../shared/harness-history'
import { loadHarnessSession, saveHarnessSession } from './history'
import { runFinchTurn } from './finch-runtime'

function display(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}]/gu, (char) =>
    char === '\n' ? char : `\\u{${char.codePointAt(0)?.toString(16)}}`
  )
}

async function confirmTool(
  tool: string,
  root: string,
  description: string,
  controller: AbortController
) {
  const { stdin, stderr } = process
  if (!stdin.isTTY || !stderr.isTTY) {
    console.error('Approval requires an interactive terminal. Denied.')
    return false
  }
  const input = createInterface({ input: stdin, output: stderr })
  input.once('SIGINT', () => controller.abort())
  try {
    console.error(display(`${root}\n${description}`))
    const answer = await input.question(`Allow Finch ${tool} once? [y/N] `, {
      signal: controller.signal
    })
    return /^(yes|y)$/i.test(answer.trim())
  } finally {
    input.close()
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      resume: { type: 'string' },
      workspace: { type: 'string' },
      read: { type: 'boolean' },
      agent: { type: 'boolean' },
      permission: { type: 'string' },
      image: { type: 'string', multiple: true },
      help: { type: 'boolean', short: 'h' }
    }
  })
  const prompt = positionals.join(' ').trim()
  if (values.help || (!prompt && !values.image?.length)) {
    console.error(
      'Usage: pnpm finch [--workspace PATH] [--read | --agent [--permission ask|auto|full-access]] [--image PATH] [--resume UUID] "prompt"\n--agent allows workspace reads. ask confirms changes and shell commands. auto allows file edits. full-access also auto-approves shell. Approved commands run as your user without a workspace sandbox.\nSet FINCH_BASE_URL, FINCH_MODEL and optionally FINCH_API_KEY and FINCH_REASONING_EFFORT.'
    )
    if (!values.help) {
      process.exitCode = 2
    }
    return
  }
  if ((values.agent && values.read) || (values.permission !== undefined && !values.agent)) {
    throw new Error('Use --agent with --permission, or --read alone')
  }
  const permission = values.permission ?? 'ask'
  if (permission !== 'ask' && permission !== 'auto' && permission !== 'full-access') {
    throw new Error('Expected ask, auto or full-access')
  }
  const model = process.env.FINCH_MODEL?.trim()
  const baseUrl = process.env.FINCH_BASE_URL?.trim()
  if (!model || !baseUrl) {
    throw new Error('Set FINCH_BASE_URL and FINCH_MODEL')
  }
  endpoint(baseUrl)
  const effort = process.env.FINCH_REASONING_EFFORT?.trim()
  if (effort && !reasoningLevelPattern.test(effort)) {
    throw new Error('Invalid FINCH_REASONING_EFFORT')
  }
  const workspace = await realpath(values.workspace ?? process.cwd())
  if (!(await lstat(workspace)).isDirectory()) {
    throw new Error('Expected a workspace directory')
  }
  const sessionId = values.resume?.toLowerCase() ?? randomUUID()
  if (!isValidHarnessSessionId(sessionId)) {
    throw new Error('Invalid Finch session ID')
  }
  const root = process.env.FINCH_SESSIONS_DIR || join(homedir(), '.canopy', 'finch-cli')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const release = await lock(join(root, sessionId), { onCompromised: cancel })
  process.once('SIGINT', cancel)
  process.once('SIGTERM', cancel)
  try {
    const existing = await loadHarnessSession(sessionId, root)
    if (values.resume && !existing) {
      throw new Error('Finch session not found')
    }
    if (existing && existing.workspace !== workspace) {
      throw new Error('Resume in the original workspace')
    }
    const signal = controller.signal
    const files = localWorkspace(workspace, signal)
    const images = await localImages(files, values.image ?? [], signal)
    const tools: SessionTool[] = values.agent
      ? [...harnessTools]
      : values.read
        ? ['ls', 'find', 'grep', 'read']
        : []
    const provider = {
      id: model,
      model,
      baseUrl,
      apiKey: process.env.FINCH_API_KEY,
      reasoningLevels: effort ? [effort] : undefined,
      toolCall: tools.length > 0
    }
    const enabled = availableHarnessTools(provider, tools, { localWorkspace: true })
    const instructions = enabled.includes('read')
      ? await readProjectInstructions(files, await files.list(workspace))
      : undefined
    const session: HarnessSessionSaveInput = {
      ...existing,
      sessionId,
      workspace,
      worktreeId: workspace,
      executionHostId: 'local',
      modelId: model,
      modelName: model,
      thinking: effort ? `effort:${effort}` : undefined,
      permissionMode: permission,
      messages: [
        ...(existing?.messages ?? []),
        { role: 'user', content: prompt, ...(images.length ? { images } : {}) }
      ]
    }
    await runFinchTurn(
      {
        session,
        workspace,
        localWorkspace: true,
        instructions,
        thinking: session.thinking,
        modelId: model,
        requestId: randomUUID(),
        revision: ''
      },
      {
        model: provider,
        tools,
        signal,
        emit(event) {
          if (event.type === 'started') {
            console.error(`Session ${sessionId}`)
          }
          if (
            event.type === 'step' &&
            event.message?.role === 'assistant' &&
            !event.message.tool_calls?.length
          ) {
            console.log(display(event.message.content ?? ''))
          }
        },
        async execute(call) {
          const result: FinchToolResult = { content: '', status: 'ok', approvalMs: 0 }
          if (values.agent) {
            console.error(display(`Finch · ${call.function.name}`))
          }
          result.content = await executeFinchTool(call, {
            workspace: files,
            enabled,
            signal,
            permissionMode: permission,
            shell: (command) => runFinchShell(workspace, command, signal),
            async onSetTitle(title) {
              session.title = title
              session.titleSource = 'agent'
              return title
            },
            async approve(description) {
              const start = performance.now()
              const approved = await confirmTool(
                call.function.name,
                workspace,
                description,
                controller
              )
              result.approvalMs += performance.now() - start
              if (!approved) {
                result.status = 'denied'
              }
              return approved
            }
          })
          return result
        },
        checkpoint: async (record) => {
          record.historyRevision = (await saveHarnessSession(record, root))?.historyRevision
        }
      }
    )
  } finally {
    process.off('SIGINT', cancel)
    process.off('SIGTERM', cancel)
    await release()
  }
}

void main().catch((error) => {
  console.error(display(errorMessage(error)))
  process.exitCode = 1
})
