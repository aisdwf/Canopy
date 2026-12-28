import { access, constants as fsConstants, stat } from 'node:fs/promises'
import path from 'node:path'
import type { ResolvedSvn } from '../../shared/svn/bundled-svn'
import { resolveCommandOnLocalPath } from '../command-path/command-path-resolver'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { execFileCapture } from '../git/command-runner/process-capture/exec-file-capture'
import { resolveBundledSvnCaBundle, resolveBundledSvnPath } from './bundled-svn-path'

function decode(value: unknown): string {
  return Buffer.isBuffer(value) ? decodeWindowsShellOutput(value) : String(value ?? '')
}

export type ResolveSvnOptions = {
  customPath?: string
  platform?: NodeJS.Platform
  findOnPath?: (binary: string) => Promise<string | null>
  findBundled?: () => string | null
}

async function isRunnableFile(candidate: string, platform: NodeJS.Platform): Promise<boolean> {
  const pathApi = platform === 'win32' ? path.win32 : path.posix
  if (!pathApi.isAbsolute(candidate)) {
    return false
  }
  try {
    const info = await stat(candidate)
    if (!info.isFile()) {
      return false
    }
    if (platform !== 'win32') {
      await access(candidate, fsConstants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

export async function resolveSvn(options: ResolveSvnOptions = {}): Promise<ResolvedSvn | null> {
  const platform = options.platform ?? process.platform
  const custom = options.customPath?.trim()
  if (custom && (await isRunnableFile(custom, platform))) {
    return { executable: custom, source: 'custom' }
  }
  const binary = platform === 'win32' ? 'svn.exe' : 'svn'
  const onPath = await (options.findOnPath ?? resolveCommandOnLocalPath)(binary)
  if (onPath) {
    return { executable: onPath, source: 'path' }
  }
  const bundled = (options.findBundled ?? (() => resolveBundledSvnPath(platform, process.arch)))()
  if (bundled) {
    return { executable: bundled, source: 'bundled' }
  }
  return null
}

export async function svnCommand(
  directory?: string,
  signal?: AbortSignal,
  options?: { customPath?: string }
) {
  const resolved = await resolveSvn({ customPath: options?.customPath })
  if (!resolved) {
    throw new Error(
      '找不到 svn。请在设置中指定 svn 路径，或安装 Subversion 命令行工具并加入 PATH。'
    )
  }
  const caBundle =
    resolved.source === 'bundled' && !process.env.SSL_CERT_FILE
      ? resolveBundledSvnCaBundle(resolved.executable)
      : null
  const env = caBundle ? { ...process.env, SSL_CERT_FILE: caBundle } : undefined
  return async (args: string[], stdin?: string) => {
    try {
      const { stdout, stderr } = await execFileCapture(
        resolved.executable,
        ['--non-interactive', '--no-auth-cache', ...args],
        {
          cwd: directory,
          ...(env ? { env } : {}),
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
