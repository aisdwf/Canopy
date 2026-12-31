import { access } from 'node:fs/promises'
import { resolveCliCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { expandLeadingHome } from '../../shared/shell/command-resolution/node-cli-command-resolution'
import { stripMatchingQuotes } from './editor-launcher-name'
import { bundledEditorCliPaths } from './editor-bundled-cli-paths'
import { colocatedJetBrainsGuiPath } from './jetbrains-windows-gui-launchers'
import { join, win32 } from 'node:path'
import { runProcess } from '@orca/process-host'
import { isVisualStudioLauncherExecutable } from '../../shared/editor/launch/remote-ssh-editor-launcher'
import { readdirWithFileTypes } from '../filesystem/asar-transparent-fs'
import { localRipgrepCommand } from '../ripgrep/bundled-ripgrep-path'
import {
  launchExternalEditor,
  EXTERNAL_EDITOR_CLI_COMMAND,
  buildExecutableLaunchSpec,
  buildShellLaunchSpec,
  directExecutablePath,
  isCompoundShellCommand
} from './external-editor-launch'

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

async function firstExisting(paths: string[]): Promise<string | null> {
  for (const path of paths) {
    if (await exists(path)) {
      return path
    }
  }
  return null
}

async function localEditorExecutable(command: string): Promise<string | null> {
  const direct = directExecutablePath(command, process.platform)
  if (direct === 'probe' ? await exists(command) : direct) {
    return stripMatchingQuotes(command)
  }
  if (isCompoundShellCommand(command)) {
    return null
  }
  const expanded = expandLeadingHome(command, process.platform)
  if (expanded !== command) {
    return expanded
  }
  const resolved = await resolveCliCommandAsync(command)
  if (resolved !== command) {
    return resolved
  }
  return (await firstExisting(bundledEditorCliPaths(command, process.platform))) ?? command
}

async function resolveVisualStudioExecutable(executable: string | null): Promise<string | null> {
  if (executable && win32.isAbsolute(executable)) {
    return executable
  }
  const vswhere = await firstExisting(
    [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
      .filter((root): root is string => !!root && win32.isAbsolute(root))
      .map((root) => win32.join(root, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'))
  )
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
    (await exists(path))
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
    program: await localRipgrepCommand(),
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
  const trimmed = command.trim() || EXTERNAL_EDITOR_CLI_COMMAND
  const launcher = await localEditorExecutable(trimmed)
  if (process.platform === 'win32' && isWorkspace && isVisualStudioLauncherExecutable(command)) {
    const executable = await resolveVisualStudioExecutable(launcher)
    if (!executable) {
      throw new Error('Visual Studio executable not found')
    }
    const target = await resolveVisualStudioWorkspaceTarget(path)
    return launchExternalEditor(buildExecutableLaunchSpec(executable, target, process.platform))
  }
  // VS Code and Cursor derive --remote wsl+<distro> from UNC paths.
  if (launcher === null) {
    return launchExternalEditor(buildShellLaunchSpec(trimmed, path, process.platform))
  }
  const gui = process.platform === 'win32' ? colocatedJetBrainsGuiPath(launcher) : null
  const executable = gui && (await exists(gui)) ? gui : launcher
  return launchExternalEditor(buildExecutableLaunchSpec(executable, path, process.platform))
}
