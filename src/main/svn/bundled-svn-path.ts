import { realpath, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  BUNDLED_SVN_RESOURCE_DIR,
  bundledSvnBinaryName,
  toBundledSvnPlatform,
  type BundledSvnPlatform
} from '../../shared/svn/bundled-svn'
import {
  currentWorkerEntryLayout,
  resolveDevCheckoutRoot
} from '../worker-threads/worker-thread-entry-path'

function isPackagedApp(): boolean {
  return hasAppEnvironment() && getAppEnvironment().isPackaged()
}

function candidatePaths(platform: BundledSvnPlatform): string[] {
  const binaryName = bundledSvnBinaryName(platform)
  const candidates: string[] = []
  if (process.resourcesPath) {
    candidates.push(
      join(process.resourcesPath, BUNDLED_SVN_RESOURCE_DIR, platform, 'bin', binaryName)
    )
  }
  // Packaged apps must never execute checkout-provided binaries.
  if (isPackagedApp()) {
    candidates.push(
      join(getAppEnvironment().getAppPath(), BUNDLED_SVN_RESOURCE_DIR, platform, 'bin', binaryName)
    )
    return candidates
  }
  // Never probe process.cwd(): an untrusted repo could plant resources/svn/<platform>/bin/svn.exe.
  const roots = [
    hasAppEnvironment() ? getAppEnvironment().getAppPath() : null,
    resolveDevCheckoutRoot(currentWorkerEntryLayout(__dirname)),
    /[\\/]src[\\/]main[\\/]svn$/.test(__dirname) ? resolve(__dirname, '../../..') : null
  ]
  for (const root of roots) {
    if (root) {
      candidates.push(
        join(root, 'resources', BUNDLED_SVN_RESOURCE_DIR, platform, 'bin', binaryName)
      )
    }
  }
  return candidates
}

async function firstRegularFile(candidates: string[]): Promise<string | null> {
  for (const path of candidates) {
    const info = await stat(path).catch(() => null)
    if (info?.isFile()) {
      return path
    }
  }
  return null
}

export async function resolveBundledSvnPath(
  os: NodeJS.Platform = process.platform,
  arch: string = process.arch
): Promise<string | null> {
  const platform = toBundledSvnPlatform(os, arch)
  if (!platform) {
    return null
  }
  const found = await firstRegularFile(candidatePaths(platform))
  if (!found) {
    return null
  }
  try {
    return await realpath(found)
  } catch {
    return found
  }
}

export function resolveBundledSvnCaBundle(executable: string): Promise<string | null> {
  const binDir = dirname(executable)
  const candidates = [
    join(binDir, 'ca-bundle.crt'),
    join(binDir, '..', 'ca-bundle.crt'),
    join(binDir, '..', 'etc', 'ssl', 'cert.pem')
  ]
  return firstRegularFile(candidates)
}
