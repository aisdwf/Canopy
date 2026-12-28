import { svnCommand } from './command'
import { lstat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parser } from 'sax'
import {
  canCommit,
  canRevert,
  type SvnEntry,
  type SvnOperation,
  type SvnResult
} from '../../shared/rpc-contract/source-control/svn-params'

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

export async function detectSvn(
  directory: string,
  signal?: AbortSignal,
  customPath?: string
): Promise<boolean> {
  // Modern SVN keeps one database at the root, even when opening a versioned subdirectory.
  for (let path = directory; ; path = dirname(path)) {
    signal?.throwIfAborted()
    const database = await lstat(join(path, '.svn', 'wc.db')).catch(() => null)
    if (database?.isFile()) {
      if (path === directory) {
        return true
      }
      const svn = await svnCommand(directory, signal, { customPath })
      const { text } = await svn(['info', '--show-item', 'wc-root', '--', '.'])
      return Boolean(text.trim())
    }
    if (path === dirname(path)) {
      return false
    }
  }
}

const writes = new Set<string>()

export async function runSvn(
  directory: string,
  operation: SvnOperation,
  signal?: AbortSignal,
  customPath?: string
): Promise<SvnResult> {
  const svn = await svnCommand(directory, signal, { customPath })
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
      const eligible = action === 'revert' ? canRevert : canCommit
      for (const path of paths) {
        await checkPath(directory, path)
        const entry = entries.get(path)
        if (!entry || (action === 'add' ? entry.item !== 'unversioned' : !eligible(entry))) {
          throw new Error(`文件状态已变化或不支持此操作，请刷新后重新选择：${path}`)
        }
      }
      // A deleted directory includes its entire subtree even with --depth empty.
      const removals = paths.filter((path) =>
        ['deleted', 'replaced', 'missing'].includes(entries.get(path)?.item ?? '')
      )
      if (removals.length) {
        const kinds = await svn(['info', '--xml', '--', ...removals.map((path) => `./${path}@`)])
        if (kinds.warnings || parseInfo(kinds.text).fileCount !== removals.length) {
          throw new Error('此操作可能影响整个目录，请使用 SVN 客户端单独处理。')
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
