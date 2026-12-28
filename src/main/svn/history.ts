import { parser } from 'sax'
import type { SvnProject, SvnChange, SvnRevision } from '../../shared/source-control/svn-board'
import { svnCommand } from './command'

export type Connection = SvnProject & { password: string }
export type Watch = Connection & { prefix: string }

export function projectUrl(input: string) {
  const url = new URL(input)
  if (
    !['http:', 'https:', 'svn:'].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /[\\\r\n]/.test(input) ||
    /%2f|%5c|%00/i.test(input)
  ) {
    throw new Error('请输入 HTTP、HTTPS 或 SVN 目录地址，不含凭据、查询参数或片段。')
  }
  return url.href.replace(/\/+$/, '')
}

async function remote(project: Connection, args: string[], target: string, customPath?: string) {
  const run = await svnCommand(undefined, undefined, { customPath })
  const auth = project.username ? ['--username', project.username] : []
  if (project.password) {
    auth.push('--password-from-stdin')
  }
  const { text } = await run(
    [...args, ...auth, '--', target],
    project.password ? `${project.password}\n` : undefined
  )
  return text
}

export async function verifyProject(project: Connection, customPath?: string): Promise<Watch> {
  const xml = await remote(project, ['info', '--xml'], `${project.url}@`, customPath)
  const reader = parser(true)
  let relative = ''
  let inRelative = false
  reader.onopentag = ({ name, attributes }) => {
    if (name === 'entry' && attributes.kind !== 'dir') {
      throw new Error('请选择 SVN 仓库或目录。')
    }
    inRelative = name === 'relative-url'
  }
  reader.ontext = (text) => {
    if (inRelative) {
      relative += text
    }
  }
  reader.onclosetag = () => {
    inRelative = false
  }
  reader.write(xml).close()
  if (!relative.startsWith('^/')) {
    throw new Error('无法识别 SVN 项目路径。')
  }
  const watch = {
    ...project,
    prefix: decodeURIComponent(relative.trim().slice(1)).replace(/\/$/, '')
  }
  await history(watch, undefined, 1, customPath)
  return watch
}

export function parseLog(xml: string, prefix: string): SvnRevision[] {
  const revisions: SvnRevision[] = []
  const reader = parser(true)
  let entry: SvnRevision | undefined
  let value = ''
  let action = ''
  let directory = false
  reader.onopentag = ({ name, attributes }) => {
    value = ''
    if (name === 'logentry') {
      entry = {
        revision: Number(attributes.revision),
        author: '',
        date: '',
        message: '',
        changes: []
      }
    } else if (name === 'path') {
      action = String(attributes.action)
      directory = attributes.kind === 'dir'
    }
  }
  reader.ontext = reader.oncdata = (part) => {
    value += part
  }
  reader.onclosetag = (name) => {
    if (!entry) {
      return
    }
    if (name === 'author') {
      entry.author = value
    }
    if (name === 'date') {
      entry.date = value
    }
    if (name === 'msg') {
      entry.message = value
    }
    // Verbose log includes sibling projects touched by the same commit.
    if (
      name === 'path' &&
      (value === prefix || value.startsWith(`${prefix}/`)) &&
      (action === 'M' || action === 'A' || action === 'D' || action === 'R')
    ) {
      entry.changes.push({ path: value.slice(prefix.length + 1) || '.', action, directory })
    }
    if (name === 'logentry') {
      revisions.push(entry)
      entry = undefined
    }
  }
  reader.write(xml).close()
  return revisions
}

export async function history(project: Watch, before?: number, limit = 50, customPath?: string) {
  if (before === 1) {
    return []
  }
  const xml = await remote(
    project,
    [
      'log',
      '--xml',
      '--verbose',
      '--stop-on-copy',
      '-l',
      String(limit),
      '-r',
      `${before ? before - 1 : 'HEAD'}:1`
    ],
    `${project.url}@`,
    customPath
  )
  return parseLog(xml, project.prefix)
}

export async function fileDiff(
  project: Watch,
  revision: number,
  change: SvnChange,
  customPath?: string
) {
  const { path, action } = change
  const parts = path.split('/')
  if (
    change.directory ||
    parts.some((part) => !part || part === '.' || part === '..' || /[\\\0]/.test(part))
  ) {
    throw new Error('请选择项目内的文件。')
  }
  const url = `${project.url}/${parts.map((part) => encodeURIComponent(part)).join('/')}`
  // A deleted target must be located in the preceding revision.
  const peg = action === 'D' ? revision - 1 : revision
  return remote(
    project,
    ['diff', '--internal-diff', '--depth', 'empty', '-c', String(revision)],
    `${url}@${peg}`,
    customPath
  )
}
