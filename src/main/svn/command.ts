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
  accepts?: (client: ResolvedSvn) => Promise<boolean>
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
  const accepts = options.accepts ?? (async () => true)
  const custom = options.customPath?.trim()
  if (
    custom &&
    (await isRunnableFile(custom, platform)) &&
    (await accepts({ executable: custom, source: 'custom' }))
  ) {
    return { executable: custom, source: 'custom' }
  }
  const binary = platform === 'win32' ? 'svn.exe' : 'svn'
  const onPath = await (options.findOnPath ?? resolveCommandOnLocalPath)(binary)
  if (onPath && (await accepts({ executable: onPath, source: 'path' }))) {
    return { executable: onPath, source: 'path' }
  }
  const bundled = options.findBundled
    ? options.findBundled()
    : await resolveBundledSvnPath(platform, process.arch)
  if (bundled && (await accepts({ executable: bundled, source: 'bundled' }))) {
    return { executable: bundled, source: 'bundled' }
  }
  return null
}

export async function probeSvn(customPath?: string) {
  let version = ''
  const failures: string[] = []
  const client = await resolveSvn({
    customPath,
    async accepts(candidate) {
      try {
        const { stdout } = await execFileCapture(candidate.executable, ['--version', '--quiet'], {
          windowsHide: true,
          timeout: 5000,
          maxBuffer: 4096,
          encoding: null
        })
        const match = /^(\d+)\.(\d+)\.\d+/.exec(decode(stdout).trim())
        if (match && (Number(match[1]) > 1 || (match[1] === '1' && Number(match[2]) >= 10))) {
          version = match[0]
          return true
        }
        failures.push(`${candidate.executable} 需要 SVN 1.10 或更高版本。`)
      } catch {
        failures.push(`${candidate.executable} 无法启动，请检查程序及其依赖。`)
      }
      return false
    }
  })
  return { client, version, error: failures.join(' ') }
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
  return svnRunner(resolved, directory, signal)
}

export async function svnRunner(resolved: ResolvedSvn, directory?: string, signal?: AbortSignal) {
  const caBundle =
    resolved.source === 'bundled' && !process.env.SSL_CERT_FILE
      ? await resolveBundledSvnCaBundle(resolved.executable)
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
      if (!directory) {
        if (/E230001|E230002|certificate verification failed/i.test(detail)) {
          throw new Error(`SVN 证书验证失败，请检查服务器证书和受信任的 CA。 ${detail}`)
        }
        if (/E175013|E220004|E220001|E170013.*forbidden/i.test(detail)) {
          throw new Error(`当前账号无法访问该路径，请尝试有权限的子目录地址。 ${detail}`)
        }
        if (/E215003/.test(detail)) {
          throw new Error(`SVN 客户端未能保存认证信息。 ${detail}`)
        }
        if (/E215004/.test(detail)) {
          throw new Error(`SVN 认证失败，请检查用户名、密码和服务器要求的登录方式。 ${detail}`)
        }
        if (/E170001/.test(detail)) {
          throw new Error(`SVN 拒绝访问，请核对登录账号和目录权限。 ${detail}`)
        }
        if (/E175003|does not support the HTTP\/DAV protocol/i.test(detail)) {
          throw new Error(
            `该地址未提供 SVN 服务，请填写完整仓库地址。多个仓库可分别添加连接。 ${detail}`
          )
        }
      }
      throw new Error(detail || 'SVN 操作超时、输出过大或执行失败。请刷新状态后再试。')
    }
  }
}
