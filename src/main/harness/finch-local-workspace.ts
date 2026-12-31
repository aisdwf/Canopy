import { runProcess } from '@orca/process-host'
import { isUtf8 } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { link, lstat, open, readdir, realpath, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { checkedPath, type FinchWorkspace } from '../../shared/finch-workspace'
import { getDiskBaselineSignature } from '../../shared/file-write/disk-baseline-signature'
import { renameFileWithWindowsRetryAsync } from '../../shared/file-write/windows-retry-file-operations'
import { bestEffortFsyncDirectory } from '../../shared/secure-storage/secure-file-async-write'
import { ripgrepPatternModeArgs } from '../../shared/ripgrep/ripgrep-pattern-mode-args'
import { detectImageFileSignature } from '../../shared/file-content/image-file-signature'
import {
  AGENT_IMAGE_MAX_BYTES,
  assertClipboardImageByteLengthWithinLimit
} from '../../shared/clipboard/clipboard-image'
import { readLocalFileBounded } from '../filesystem/local-file-io/local-regular-file-read'
import { fileStatSignature } from '../filesystem/file-stat-signature'
import { localRipgrepCommand } from '../ripgrep/bundled-ripgrep-path'
import { commandEnvironment } from './finch-process'

const textLimit = 4 * 1024 * 1024

async function regularFile(path: string, limit: number) {
  const handle = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  )
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > limit) {
      throw new Error('Expected a regular file within the size limit')
    }
    return await readLocalFileBounded(handle, limit, stat.size)
  } finally {
    await handle.close()
  }
}

async function readText(path: string) {
  const bytes = await regularFile(path, textLimit)
  if (bytes.includes(0) || !isUtf8(bytes)) {
    throw new Error('Expected UTF-8 text')
  }
  return { content: bytes.toString('utf8') }
}

export async function localImages(workspace: FinchWorkspace, paths: string[], signal: AbortSignal) {
  const images: string[] = []
  let total = 0
  for (const path of paths) {
    const file = await checkedPath(workspace, signal, path)
    const bytes = await regularFile(file, AGENT_IMAGE_MAX_BYTES)
    total += bytes.length
    assertClipboardImageByteLengthWithinLimit(total)
    const signature = detectImageFileSignature(bytes)
    if (!signature) {
      throw new Error('Expected a PNG, JPEG, GIF or WebP image')
    }
    images.push(`data:${signature.mimeType};base64,${bytes.toString('base64')}`)
  }
  return images
}

async function search(
  root: string,
  signal: AbortSignal,
  query: string,
  mode: 'find' | 'grep',
  regex = false
) {
  const args = ['--no-config', '--no-follow', '--color=never']
  if (mode === 'find') {
    args.push('--files', '--null')
  } else {
    args.push(
      '--max-filesize',
      '4M',
      '--line-number',
      '--with-filename',
      '--max-columns',
      '512',
      '--max-columns-preview',
      ...ripgrepPatternModeArgs(query, regex),
      '-e',
      query
    )
  }
  const result = await runProcess({
    program: await localRipgrepCommand(),
    args: [...args, '.'],
    cwd: root,
    env: commandEnvironment(),
    signal,
    timeoutMs: 15000,
    maxOutputBytes: 4 * 1024 * 1024
  })
  signal.throwIfAborted()
  if (result.timedOut || (result.code !== 0 && result.code !== 1)) {
    throw new Error(result.stderr || 'Search failed')
  }
  const matches = result.stdout.split(mode === 'find' ? '\0' : '\n')
  const needle = query.toLowerCase()
  const lines: string[] = []
  for (const line of matches) {
    if (line && (mode === 'grep' || line.toLowerCase().includes(needle))) {
      lines.push(line)
    }
    if (lines.length > 100) {
      break
    }
  }
  const truncated = result.outputTruncated || lines.length > 100
  return (lines.slice(0, 100).join('\n') || 'No matches') + (truncated ? '\n[truncated]' : '')
}

export function localWorkspace(root: string, signal: AbortSignal): FinchWorkspace {
  return {
    root,
    async list(directory) {
      const entries = await readdir(directory, { withFileTypes: true })
      return entries.map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
        isSymlink: entry.isSymbolicLink()
      }))
    },
    read: readText,
    find: (query) => search(root, signal, query, 'find'),
    grep: (query, regex) => search(root, signal, query, 'grep', regex),
    async write(filePath, content, condition, beforeWrite) {
      const path = resolve(filePath)
      const parent = dirname(path)
      if ((await realpath(parent)) !== parent) {
        throw new Error('Workspace path changed')
      }
      if (
        Buffer.byteLength(content) > textLimit ||
        content.includes('\0') ||
        Buffer.from(content).toString('utf8') !== content
      ) {
        throw new Error('Expected UTF-8 text up to 4 MiB')
      }
      const original = condition.allowMissing ? null : await lstat(path, { bigint: true })
      if (original) {
        if (!original.isFile() || original.nlink !== 1n) {
          throw new Error('Expected a regular file without additional hard links')
        }
        const current = await readText(path)
        if (getDiskBaselineSignature(current.content) !== condition.expectedSignature) {
          return { ok: false, diskConflict: 'changed' }
        }
        if (current.content === content) {
          return { ok: true, unchanged: true }
        }
      }
      const temp = `${path}.finch-${randomUUID()}`
      const handle = await open(temp, 'wx', 0o600)
      try {
        try {
          await handle.writeFile(content)
          if (original) {
            await handle.chmod(Number(original.mode & 0o777n))
          }
          await handle.sync()
        } finally {
          await handle.close()
        }
        const verify = async () => {
          if ((await realpath(parent)) !== parent) {
            throw new Error('Workspace path changed')
          }
          if (
            original &&
            fileStatSignature(await lstat(path, { bigint: true })) !== fileStatSignature(original)
          ) {
            return false
          }
          beforeWrite()
          return true
        }
        if (original) {
          if (!(await renameFileWithWindowsRetryAsync(temp, path, verify, { signal }))) {
            return { ok: false, diskConflict: 'changed' }
          }
        } else {
          await verify()
          await link(temp, path)
        }
        await bestEffortFsyncDirectory(parent)
        return { ok: true }
      } finally {
        await rm(temp, { force: true })
      }
    }
  }
}
