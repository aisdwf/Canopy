import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { parser } from 'sax'
import { resolveCommandOnLocalPath } from '../command-path/command-path-resolver'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import {
  canCommit,
  type SvnEntry,
  type SvnOperation,
  type SvnResult
} from '../../shared/rpc-contract/source-control/svn-params'
import { execFileCapture } from '../git/command-runner/process-capture/exec-file-capture'

function parseSvnStatus(xml: string): SvnEntry[] {
  const entries: SvnEntry[] = []
  const reader = parser(true)
  let path = ''
  reader.onopentag = (tag) => {
    const attrs = tag.attributes
    if (tag.name === 'entry') {
      path = relativePath(String(attrs.path))
    } else if (tag.name === 'wc-status') {
      const item = String(attrs.item)
      const props = String(attrs.props)
      const conflicted =
        item === 'conflicted' || props === 'conflicted' || attrs['tree-conflicted'] === 'true'
      if (conflicted || item !== 'normal' || props === 'modified') {
        entries.push({ path, item, props, conflicted })
      }
    }
  }
  reader.write(xml).close()
  return entries
}

function parseInfo(xml: string) {
  let fileCount = 0
  const reader = parser(true)
  let revision = ''
  let url = ''
  let inUrl = false
  reader.onopentag = (tag) => {
    if (tag.name === 'entry') {
      if (tag.attributes.kind === 'file') {
        fileCount++
      }
      revision = String(tag.attributes.revision)
    }
    inUrl = tag.name === 'url'
  }
  reader.ontext = (text) => {
    if (inUrl) {
      url += text
    }
  }
  reader.onclosetag = () => {
    inUrl = false
  }
  reader.write(xml).close()
  if (!url || !revision) {
    throw new Error('SVN 无法识别此工作副本。')
  }
  return { fileCount, url: url.replace(/(:\/\/)[^/]*@/, '$1'), revision }
}

function decode(value: unknown): string {
  return Buffer.isBuffer(value) ? decodeWindowsShellOutput(value) : String(value ?? '')
}

function relativePath(path: string) {
  return process.platform === 'win32' ? path.replaceAll('\\', '/') : path
}

async function checkPath(directory: string, path: string) {
  if (path === '.') {
    return
  }
  const parts = path.split('/')
  if (
    /[\\:\0]/.test(path) ||
    parts.some(
      (part) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /^\.svn$/i.test(part) ||
        (process.platform === 'win32' && /[. ]$/.test(part))
    )
  ) {
    throw new Error('请选择工作副本内的相对路径。')
  }
  let parent = directory
  for (const part of parts.slice(0, -1)) {
    parent = join(parent, part)
    if (!(await lstat(parent)).isDirectory()) {
      throw new Error('SVN 路径不能经过符号链接。')
    }
  }
}

const writes = new Set<string>()

export async function runSvn(
  directory: string,
  operation: SvnOperation,
  signal?: AbortSignal
): Promise<SvnResult> {
  const executable = await resolveCommandOnLocalPath(
    process.platform === 'win32' ? 'svn.exe' : 'svn'
  )
  if (!executable) {
    throw new Error('找不到 svn。请在工作区主机安装 Subversion 命令行工具并加入 PATH。')
  }
  const svn = async (args: string[], stdin?: string) => {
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
      if (/E155007|W155007/.test(detail)) {
        throw new Error('当前目录不是 SVN 工作副本，请打开已检出的文件夹。')
      }
      throw new Error(detail || 'SVN 操作超时、输出过大或执行失败。请刷新状态后再试。')
    }
  }
  async function status() {
    const { text, warnings } = await svn(['status', '--xml', '--ignore-externals', '--', '.'])
    if (warnings) {
      throw new Error(warnings)
    }
    return parseSvnStatus(text)
  }
  const { action } = operation
  if (action === 'status' || action === 'update') {
    const { url, revision } = parseInfo((await svn(['info', '--xml', '--', '.'])).text)
    if (action === 'status') {
      return { action, directory, url, revision, entries: await status() }
    }
  }
  if (action === 'diff') {
    const path = relativePath(operation.path)
    await checkPath(directory, path)
    // --old fixes the peg target so literal @ characters in the relative path survive.
    const { text } = await svn([
      'diff',
      '--internal-diff',
      '--depth',
      'empty',
      '--old=.',
      '--',
      `./${path}`
    ])
    return { action, path, diff: text }
  }
  if (writes.has(directory)) {
    throw new Error('此工作副本有正在进行的 SVN 操作。')
  }
  writes.add(directory)
  try {
    const paths = action === 'update' ? ['.'] : [...new Set(operation.paths.map(relativePath))]
    let args: string[]
    if (action === 'update') {
      args = ['update', '--ignore-externals', '--accept', 'postpone', '--', '.']
    } else {
      const entries = new Map((await status()).map((entry) => [entry.path, entry]))
      for (const path of paths) {
        await checkPath(directory, path)
        const entry = entries.get(path)
        if (!entry || (action === 'add' ? entry.item !== 'unversioned' : !canCommit(entry))) {
          throw new Error(`文件状态已变化或不支持此操作，请刷新后重新选择：${path}`)
        }
      }
      // A deleted directory includes its entire subtree even with --depth empty.
      const removals = paths.filter((path) =>
        ['deleted', 'replaced'].includes(entries.get(path)?.item ?? '')
      )
      if (removals.length) {
        const kinds = await svn(['info', '--xml', '--', ...removals.map((path) => `./${path}@`)])
        if (kinds.warnings || parseInfo(kinds.text).fileCount !== removals.length) {
          throw new Error('删除或替换目录会递归提交子项，请使用 SVN 客户端单独处理。')
        }
      }
      args = [action, '--depth', 'empty']
      if (action === 'commit') {
        args.push('--file', '-', '--encoding', 'UTF-8')
      }
      args.push('--', ...paths.map((path) => `./${path}@`))
    }
    const { text, warnings } = await svn(args, action === 'commit' ? operation.message : undefined)
    return { action, paths, output: [text.trim(), warnings].filter(Boolean).join('\n') }
  } finally {
    writes.delete(directory)
  }
}
