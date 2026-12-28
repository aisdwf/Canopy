import { resolveCommandOnLocalPath } from '../command-path/command-path-resolver'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { execFileCapture } from '../git/command-runner/process-capture/exec-file-capture'

function decode(value: unknown): string {
  return Buffer.isBuffer(value) ? decodeWindowsShellOutput(value) : String(value ?? '')
}

export function resolveSvn() {
  return resolveCommandOnLocalPath(process.platform === 'win32' ? 'svn.exe' : 'svn')
}

export async function svnCommand(directory?: string, signal?: AbortSignal) {
  const executable = await resolveSvn()
  if (!executable) {
    throw new Error('找不到 svn。请在工作区主机安装 Subversion 命令行工具并加入 PATH。')
  }
  return async (args: string[], stdin?: string) => {
    try {
      const { stdout, stderr } = await execFileCapture(
        executable,
        ['--non-interactive', '--no-auth-cache', ...args],
        {
          cwd: directory,
          windowsHide: true,
          timeout: 60000,
          maxBuffer: 8 * 1024 * 1024,
          signal,
          stdin,
          encoding: null,
          terminationBarrier: true
        }
      )
      return { text: decode(stdout), warnings: decode(stderr).trim() }
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new Error('找不到 SVN 命令或工作副本目录。')
      }
      const detail = error instanceof Error && 'stderr' in error ? decode(error.stderr).trim() : ''
      if (directory && /E155007|W155007/.test(detail)) {
        throw new Error('当前目录不是 SVN 工作副本，请打开已检出的文件夹。')
      }
      throw new Error(detail || 'SVN 操作超时、输出过大或执行失败。请刷新状态后再试。')
    }
  }
}
