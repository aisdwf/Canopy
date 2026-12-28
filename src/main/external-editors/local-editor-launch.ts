import { existsSync } from 'node:fs'
import { join, win32 } from 'node:path'
import { runProcess } from '@orca/process-host'
import { isVisualStudioLauncherExecutable } from '../../shared/editor/launch/remote-ssh-editor-launcher'
import { readdirWithFileTypes } from '../filesystem/asar-transparent-fs'
import { bundledRipgrepCommand } from '../ripgrep/bundled-ripgrep-path'
import {
  launchExternalEditor,
  resolveExternalEditorExecutable,
  resolveExternalEditorLaunchSpec
} from './external-editor-launch'

async function resolveVisualStudioExecutable(command: string): Promise<string | null> {
  const executable = resolveExternalEditorExecutable(command)
  if (executable && win32.isAbsolute(executable)) {
    return executable
  }
  const vswhere = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter((root): root is string => !!root && win32.isAbsolute(root))
    .map((root) => win32.join(root, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'))
    .find(existsSync)
  if (!vswhere) {
    return null
  }
  const result = await runProcess({
    program: vswhere,
    args: ['-latest', '-prerelease', '-utf8', '-property', 'productPath'],
    timeoutMs: 3000
  })
  const path = result.stdout.trim()
  return result.code === 0 &&
    win32.isAbsolute(path) &&
    win32.basename(path).toLowerCase() === 'devenv.exe' &&
    existsSync(path)
    ? path
    : null
}

async function resolveVisualStudioWorkspaceTarget(root: string): Promise<string> {
  const entries = await readdirWithFileTypes(root).catch(() => null)
  if (!entries) {
    return root
  }
  const rootSolution = entries
    .filter((entry) => entry.isFile() && /\.sln$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort()[0]
  if (rootSolution) {
    return join(root, rootSolution)
  }

  const listing = await runProcess({
    program: bundledRipgrepCommand(),
    cwd: root,
    args: [
      '--files',
      '--no-config',
      '--null',
      '--path-separator',
      '/',
      '--glob',
      '*.[sS][lL][nN]',
      '--glob',
      '!**/.*/',
      '--glob',
      '!**/node_modules/'
    ],
    timeoutMs: 3000,
    maxOutputBytes: 256 * 1024,
    killOnOutputLimit: true
  }).catch(() => null)
  if (!listing || listing.code !== 0 || listing.timedOut || listing.outputTruncated) {
    return root
  }
  // Prefer the shallowest solution, then the first relative path, regardless of traversal order.
  const solutions = listing.stdout.split('\0').filter(Boolean).sort()
  solutions.sort((a, b) => a.split('/').length - b.split('/').length)
  return solutions.length ? join(root, solutions[0]) : root
}

export async function launchLocalEditor(
  command: string,
  path: string,
  isWorkspace = false
): Promise<void> {
  if (process.platform === 'win32' && isWorkspace && isVisualStudioLauncherExecutable(command)) {
    const executable = await resolveVisualStudioExecutable(command)
    if (!executable) {
      throw new Error('Visual Studio executable not found')
    }
    const target = await resolveVisualStudioWorkspaceTarget(path)
    return launchExternalEditor(resolveExternalEditorLaunchSpec(executable, target))
  }
  // VS Code and Cursor derive --remote wsl+<distro> from UNC paths.
  return launchExternalEditor(resolveExternalEditorLaunchSpec(command, path))
}
