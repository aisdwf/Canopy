import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import { removeTree } from '../../shared/file-write/windows-transient-lock-removal'
import { isSafeOwnedDirectory } from '../../shared/secure-storage/owned-private-directory'
import { isFolderWorkspaceInstanceId, splitWorktreeId } from '../../shared/worktree/id'
import { isMissingPathError } from '../filesystem/owned-temp-staging-root'

const operations = new Map<string, Promise<void>>()
const markerName = '.canopy-worktree'

async function entry(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if (isMissingPathError(error)) {
      return null
    }
    throw error
  }
}

async function createDirectory(path: string): Promise<boolean> {
  try {
    await mkdir(path, { mode: 0o700 })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      return false
    }
    throw error
  }
}

async function outsideCheckout(parent: string): Promise<boolean> {
  // An outer checkout would pick up even a sibling directory with git add -A.
  for (let current = parent; ; current = dirname(current)) {
    if (await entry(join(current, '.git'))) {
      return false
    }
    if (current === dirname(current)) {
      return true
    }
  }
}

async function managedDirectory(checkout: string, create: boolean): Promise<string | undefined> {
  const parent = dirname(checkout)
  const root = join(parent, 'temp')
  const directory = join(root, basename(checkout))
  if (!(await outsideCheckout(parent))) {
    return
  }
  if (create) {
    await createDirectory(root)
  }
  const rootStat = await entry(root)
  if (
    !rootStat?.isDirectory() ||
    (process.getuid && (rootStat.uid !== process.getuid() || (rootStat.mode & 0o022) !== 0)) ||
    (await entry(join(root, '.git')))
  ) {
    return
  }
  const created = create && (await createDirectory(directory))
  const stat = await entry(directory)
  if (!stat || !isSafeOwnedDirectory(stat) || (await entry(join(directory, '.git')))) {
    return
  }
  const marker = join(directory, markerName)
  // A copy of the marker must not authorize deleting a different directory.
  const owner = JSON.stringify({ checkout, inode: stat.ino, created: stat.birthtimeMs })
  if (created) {
    await writeFile(marker, owner, { flag: 'wx', mode: 0o600 })
  } else {
    const proof = await entry(marker)
    if (
      !proof?.isFile() ||
      proof.size !== Buffer.byteLength(owner) ||
      (await readFile(marker, 'utf8')) !== owner
    ) {
      return
    }
  }
  return directory
}

function checkoutPath(path: string | null | undefined): string | undefined {
  if (!path || !isAbsolute(path) || isWslUncPath(path)) {
    return
  }
  const absolute = resolve(path)
  const name = basename(absolute)
  return name && name.toLowerCase() !== 'temp' ? absolute : undefined
}

export async function worktreeTempEnv(worktreePath: string | null | undefined) {
  const path = checkoutPath(worktreePath)
  if (!path) {
    return
  }
  return runKeyedSerializedOperation(operations, path, async () => {
    try {
      const checkout = join(await realpath(dirname(path)), basename(path))
      if (!(await entry(checkout))?.isDirectory()) {
        return
      }
      const git = await entry(join(checkout, '.git'))
      if (!git?.isDirectory() && !git?.isFile()) {
        return
      }
      const directory = await managedDirectory(checkout, true)
      if (!directory) {
        return
      }
      const runtime = join(directory, '.runtime')
      await createDirectory(runtime)
      if (!isSafeOwnedDirectory(await lstat(runtime)) || (await entry(join(runtime, '.git')))) {
        return
      }
      return { CANOPY_TEMP_DIR: directory, TMPDIR: runtime, TEMP: runtime, TMP: runtime }
    } catch (error) {
      console.warn('[worktree-temp] Could not prepare temporary directory', path, error)
      return undefined
    }
  })
}

export async function removeWorktreeTemp(worktreeId: string): Promise<void> {
  const path = checkoutPath(splitWorktreeId(worktreeId)?.worktreePath)
  if (!path || isFolderWorkspaceInstanceId(worktreeId)) {
    return
  }
  await runKeyedSerializedOperation(operations, path, async () => {
    try {
      const checkout = join(await realpath(dirname(path)), basename(path))
      const directory = await managedDirectory(checkout, false)
      // A replacement checkout may already own this path.
      if (directory && !(await entry(checkout))) {
        await removeTree(directory)
      }
    } catch (error) {
      if (!isMissingPathError(error)) {
        console.warn('[worktree-temp] Could not clean up temporary directory', path, error)
      }
    }
  })
}
