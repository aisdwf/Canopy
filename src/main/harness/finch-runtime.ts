import { publicReply } from './reasoning'
import type { FinchEvent, FinchToolResult, FinchTurn } from '../../shared/finch-turn'
import { finchResultLimit } from '../../shared/finch-turn'
import {
  availableHarnessTools,
  type HarnessCall,
  type HarnessMessage,
  type HarnessProvider,
  type HarnessSnapshot,
  type SessionTool
} from '../../shared/harness'
import type {
  HarnessHeader,
  HarnessSessionSaveInput,
  HarnessStep,
  HarnessToolRun
} from '../../shared/harness-history'
import { errorMessage } from '../../shared/errors/error-message'
import { complete } from './completion'

export type FinchHost = {
  model: HarnessProvider
  tools: SessionTool[]
  signal: AbortSignal
  emit: (event: FinchEvent) => void
  execute: (call: HarnessCall, vision: boolean) => Promise<FinchToolResult>
  checkpoint: (session: HarnessSessionSaveInput) => Promise<void>
  checkConfig?: () => Promise<void>
}

function observedRequest(snapshot: HarnessSnapshot, steps: HarnessStep[], prompt: HarnessMessage) {
  const { entries, ...usage } = snapshot
  const header: HarnessHeader = []
  for (const { kind, label, text } of entries) {
    if (kind !== 'system' && kind !== 'instructions' && kind !== 'schema') {
      break
    }
    header.push({ kind, label, text })
  }
  const previous = steps.findLast((step) => step.header)?.header
  const same =
    previous?.length === header.length &&
    previous.every(
      (entry, i) =>
        entry.kind === header[i].kind &&
        entry.text === header[i].text &&
        entry.label === header[i].label
    )
  const user = entries.findLast((entry) => entry.kind === 'user')?.text
  return {
    ...usage,
    header: same ? undefined : header,
    userOverride: user !== prompt.content ? user : undefined
  }
}

function lookupKey(call: HarnessCall): string | undefined {
  const { name, arguments: raw } = call.function
  if (!['ls', 'find', 'grep', 'read'].includes(name)) {
    return undefined
  }
  try {
    const args = JSON.parse(raw || '{}')
    return name + JSON.stringify(args, Object.keys(args).sort())
  } catch {
    return undefined
  }
}

async function toolResult(
  host: FinchHost,
  call: HarnessCall,
  lookups: Set<string> | undefined,
  enabled: readonly string[],
  context: Omit<FinchTurn, 'session'>
): Promise<{ content: string; run: HarnessToolRun }> {
  const key = !host.signal.aborted && lookups && lookupKey(call)
  if (key && lookups?.has(key)) {
    return {
      content: '本轮已有相同查询的结果。请使用上文结果，或调整查询参数。',
      run: { elapsedMs: 0, approvalMs: 0, status: 'skipped' }
    }
  }
  if (!key) {
    lookups?.clear()
  }
  const startedAt = performance.now()
  const run: HarnessToolRun = { status: 'ok', elapsedMs: 0, approvalMs: 0 }
  let content: string
  try {
    host.signal.throwIfAborted()
    if (!enabled.includes(call.function.name)) {
      throw new Error('Tool disabled or unknown')
    }
    const vision = host.model.vision === true && !context.issueImage
    const result = await host.execute(call, vision)
    if (vision && result.issueImage && result.status === 'ok') {
      context.issueImage = result.issueImage
    }
    if (context.workflow && result.stage) {
      context.workflow.stage = result.stage
    }
    if (context.project && result.project) {
      context.project = result.project
    }
    content = result.content
    run.status = result.status
    run.approvalMs = result.approvalMs
    if (key && result.status === 'ok') {
      lookups?.add(key)
    }
  } catch (error) {
    run.status = host.signal.aborted ? 'cancelled' : 'error'
    content = host.signal.aborted
      ? 'Cancelled. Verify any changes before retrying.'
      : `Error: ${errorMessage(error)}`
  }
  run.elapsedMs = performance.now() - startedAt
  if (content.length > finchResultLimit) {
    content = `${content.slice(0, finchResultLimit)}\n[truncated]`
  }
  return { content, run }
}

export async function runFinchTurn(turn: FinchTurn, host: FinchHost): Promise<void> {
  const { session, ...context } = turn
  const { model, tools, signal, emit, checkpoint } = host
  const messages = session.messages
  const turnIndex = messages.length - 1
  const prompt = messages[turnIndex]
  if (prompt?.role !== 'user') {
    throw new Error('Finch requires a new user message')
  }
  const steps = (session.steps ??= [])
  const timings = (session.timings ??= [])
  const startedAt = performance.now()
  const lookups = model.profile === 'concise' ? new Set<string>() : undefined
  let repeatedRounds = 0
  let nextStepAt = startedAt
  signal.throwIfAborted()
  await checkpoint(session)
  emit({ type: 'started' })
  while (true) {
    signal.throwIfAborted()
    const finishWithResults = repeatedRounds >= 2
    const requestedAt = performance.now()
    const step: HarnessStep = {
      turn: turnIndex,
      end: messages.length,
      model: model.displayName || model.model,
      status: 'ok',
      elapsedMs: 0,
      preparationMs: Math.max(0, requestedAt - nextStepAt),
      tools: [],
      windowTokens: model.contextWindow
    }
    emit({ type: 'waiting' })
    const enabled = availableHarnessTools(model, tools, context)
    let response
    try {
      await host.checkConfig?.()
      signal.throwIfAborted()
      response = await complete(
        { ...context, messages, finishWithResults },
        model,
        tools,
        signal,
        (text, phase) => emit({ type: 'delta', text, phase }),
        (text) => emit({ type: 'reasoning', text })
      )
      context.issueImage = undefined
      signal.throwIfAborted()
      if ((finishWithResults || enabled.length === 0) && response.tool_calls?.length) {
        throw new Error('Model requested tools after they were disabled')
      }
    } catch (error) {
      step.status = signal.aborted ? 'cancelled' : 'error'
      step.elapsedMs = performance.now() - requestedAt
      steps.push(step)
      await checkpoint(session)
      emit({ type: 'step', step })
      throw error
    }
    const { snapshot, ...reply } = response
    Object.assign(step, observedRequest(snapshot, steps, prompt), {
      windowTokens: model.contextWindow ?? snapshot.windowTokens,
      elapsedMs: performance.now() - requestedAt
    })
    steps.push(step)
    messages.push(reply)
    if (!reply.tool_calls?.length) {
      const { outputTokens, generationMs } = snapshot
      const timing = {
        elapsedMs: performance.now() - startedAt,
        tokensPerSecond: generationMs && outputTokens ? (outputTokens * 1000) / generationMs : null,
        finishedAt: Date.now()
      }
      while (timings.length < step.end) {
        timings.push(null)
      }
      timings[step.end] = timing
      await checkpoint(session)
      emit({ type: 'step', step, message: publicReply(reply), snapshot, timing })
      return
    }
    await checkpoint(session)
    emit({ type: 'step', step, message: publicReply(reply), snapshot })
    nextStepAt = performance.now()
    for (const call of reply.tool_calls) {
      const { content, run } = await toolResult(host, call, lookups, enabled, context)
      nextStepAt += run.elapsedMs
      step.tools.push(run)
      const message: HarnessMessage = { role: 'tool', tool_call_id: call.id, content }
      messages.push(message)
      await checkpoint(session)
      emit({ type: 'result', step, message })
    }
    repeatedRounds = step.tools.every((run) => run.status === 'skipped') ? repeatedRounds + 1 : 0
  }
}
