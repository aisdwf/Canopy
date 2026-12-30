import { runProcess } from '@orca/process-host'
import { finchResultLimit } from '../../shared/finch-turn'
import { overlayEnvironmentVariables } from '../../shared/shell/launch/environment-overlay'

export function commandEnvironment() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('FINCH_'))
  )
}

async function defaultShell(command: string) {
  const windows = process.platform === 'win32'
  const program = windows
    ? (
        await import('../providers/shell-launch/windows/pwsh-install-candidates')
      ).getWindowsPowerShellPath(process.env)
    : '/bin/sh'
  const args = windows ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command]
  return { file: program, args }
}

export async function runFinchShell(
  root: string,
  command: string,
  signal: AbortSignal,
  options?: {
    launch?: { file: string; args: string[] }
    env?: NodeJS.ProcessEnv
  }
) {
  const { file: program, args } = options?.launch ?? (await defaultShell(command))
  const result = await runProcess(
    {
      program,
      args,
      cwd: root,
      env: overlayEnvironmentVariables(commandEnvironment(), options?.env, process.platform),
      signal,
      timeoutMs: 60000,
      terminationBarrier: true,
      maxOutputBytes: finchResultLimit
    },
    'tail'
  )
  signal.throwIfAborted()
  const status = result.timedOut ? 'Timed out' : `Exit ${result.code ?? result.signal}`
  const body = [result.stdout, result.stderr].filter(Boolean).join('\n')
  const budget = finchResultLimit - 64
  const output = [
    status,
    result.outputTruncated || body.length > budget ? '[truncated]' : '',
    body.slice(-budget)
  ]
    .filter(Boolean)
    .join('\n')
  if (result.timedOut || result.code !== 0) {
    throw new Error(output)
  }
  return output
}
