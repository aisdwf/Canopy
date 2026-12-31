import { parser } from 'sax'
import type { SvnConnection, SvnChange, SvnRevision } from '../../shared/source-control/svn-board'
import { randomUUID } from 'node:crypto'
import { svnRunner } from './command'
import type { ResolvedSvn } from '../../shared/svn/bundled-svn'

export type Connection = SvnConnection & { password: string }
export type Watch = Connection & { prefix: string; name: string }
export type Directory = Pick<Watch, 'id' | 'name' | 'prefix' | 'url'>
export type RepositoryLocation = { root: string; uuid: string; prefix: string; name: string }

export function projectUrl(input: string) {
  const url = URL.parse(input)
  if (
    !url ||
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

async function remote(project: Connection, args: string[], target: string, client: ResolvedSvn) {
  const run = await svnRunner(client)
  const auth = project.username ? ['--username', project.username] : []
  if (project.password) {
    auth.push('--password-from-stdin')
  }
  // End stdin at EOF. Windows SVN treats a lone LF as part of the password.
  const { text } = await run([...args, ...auth, '--', target], project.password || undefined)
  return text
}

function directoryName(root: string, prefix: string) {
  return prefix.split('/').pop() || decodeURIComponent(root.split('/').pop() || new URL(root).host)
}

export async function discoverDirectory(
  project: Connection,
  client: ResolvedSvn
): Promise<RepositoryLocation> {
  const xml = await remote(project, ['info', '--xml'], `${project.url}@`, client)
  const reader = parser(true)
  let relative = ''
  let root = ''
  let uuid = ''
  let value = ''
  reader.onopentag = ({ name, attributes }) => {
    if (name === 'entry' && attributes.kind !== 'dir') {
      throw new Error('请选择 SVN 仓库或目录。')
    }
    value = ''
  }
  reader.ontext = reader.oncdata = (part) => {
    value += part
  }
  reader.onclosetag = (name) => {
    if (name === 'relative-url') {
      relative = value
    }
    if (name === 'root') {
      root = value
    }
    if (name === 'uuid') {
      uuid = value
    }
  }
  reader.write(xml).close()
  if (!relative.startsWith('^/') || !root || !uuid) {
    throw new Error('无法识别 SVN 项目路径。')
  }
  const prefix = decodeURIComponent(relative.slice(1)).replace(/\/$/, '')
  const name = directoryName(root, prefix)
  return { root: projectUrl(root), uuid, prefix, name }
}

export function directoryTrail(url: string, location: RepositoryLocation): Directory[] {
  const { root, name, prefix } = location
  const trail = [{ id: randomUUID(), url, name, prefix }]
  if (!url.startsWith(`${root}/`)) {
    return trail
  }
  let parentUrl = url
  let parentPrefix = prefix
  while (parentUrl !== root && parentPrefix.startsWith('/')) {
    parentUrl = parentUrl.slice(0, parentUrl.lastIndexOf('/'))
    parentPrefix = parentPrefix.slice(0, parentPrefix.lastIndexOf('/'))
    const parentName = directoryName(root, parentPrefix)
    trail.unshift({ id: randomUUID(), url: parentUrl, prefix: parentPrefix, name: parentName })
  }
  return trail
}

export async function listDirectories(parent: Watch, client: ResolvedSvn): Promise<Directory[]> {
  const xml = await remote(
    parent,
    ['list', '--xml', '--depth', 'immediates'],
    `${parent.url}@`,
    client
  )
  const reader = parser(true)
  const result: Directory[] = []
  let directory = false
  let value = ''
  reader.onopentag = ({ name, attributes }) => {
    if (name === 'entry') {
      directory = attributes.kind === 'dir'
    }
    value = ''
  }
  reader.ontext = reader.oncdata = (part) => {
    value += part
  }
  reader.onclosetag = (name) => {
    if (name === 'entry') {
      directory = false
    }
    if (directory && name === 'name' && validSegment(value)) {
      result.push({
        id: randomUUID(),
        name: value,
        prefix: `${parent.prefix}/${value}`,
        url: `${parent.url}/${encodeURIComponent(value)}`
      })
    }
  }
  reader.write(xml).close()
  return result
}

function validSegment(part: string) {
  return part && part !== '.' && part !== '..' && !/[\\/\0\r\n]/.test(part)
}

type LogEntry = SvnRevision & { changes: SvnChange[] }

export function parseLog(xml: string, prefix: string): LogEntry[] {
  const revisions: LogEntry[] = []
  const reader = parser(true)
  let entry: LogEntry | undefined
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

export async function history(project: Watch, client: ResolvedSvn, before?: number, limit = 50) {
  if (before === 1) {
    return []
  }
  const range = `${before ? before - 1 : 'HEAD'}:0`
  const xml = await remote(
    project,
    ['log', '--xml', '--stop-on-copy', '-l', String(limit), '-r', range],
    `${project.url}@`,
    client
  )
  return parseLog(xml, project.prefix).filter((entry) => entry.revision > 0)
}

export async function revisionChanges(project: Watch, client: ResolvedSvn, revision: number) {
  const xml = await remote(
    project,
    ['log', '--xml', '--verbose', '-r', String(revision)],
    `${project.url}@`,
    client
  )
  return parseLog(xml, project.prefix)[0]?.changes ?? []
}

export async function fileDiff(
  project: Watch,
  revision: number,
  change: SvnChange,
  client: ResolvedSvn
) {
  const { path, action } = change
  const parts = path.split('/')
  if (change.directory || !parts.every(validSegment)) {
    throw new Error('请选择项目内的文件。')
  }
  const url = `${project.url}/${parts.map((part) => encodeURIComponent(part)).join('/')}`
  // A deleted target must be located in the preceding revision.
  const peg = action === 'D' ? revision - 1 : revision
  return remote(
    project,
    ['diff', '--internal-diff', '--depth', 'empty', '-c', String(revision)],
    `${url}@${peg}`,
    client
  )
}
