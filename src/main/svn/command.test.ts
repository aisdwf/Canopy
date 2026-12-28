import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveSvn } from './command'

const tempDirs: string[] = []

function makeExecutable(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'canopy-svn-test-'))
  tempDirs.push(dir)
  const file = join(dir, name)
  writeFileSync(file, '#!/bin/sh\n')
  chmodSync(file, 0o755)
  return file
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('resolveSvn lookup precedence', () => {
  it('prefers custom executable, then PATH, then bundled svn', async () => {
    const custom = makeExecutable('custom-svn')
    const onPath = async () => '/usr/bin/svn'
    const bundled = () => '/app/resources/svn/win32-x64/bin/svn.exe'

    expect(
      await resolveSvn({
        customPath: custom,
        platform: 'darwin',
        findOnPath: onPath,
        findBundled: bundled
      })
    ).toEqual({ executable: custom, source: 'custom' })

    expect(
      await resolveSvn({
        customPath: 'relative/svn',
        platform: 'darwin',
        findOnPath: onPath,
        findBundled: bundled
      })
    ).toEqual({ executable: '/usr/bin/svn', source: 'path' })

    expect(
      await resolveSvn({
        customPath: '/nonexistent/svn-missing',
        platform: 'darwin',
        findOnPath: async () => null,
        findBundled: bundled
      })
    ).toEqual({ executable: '/app/resources/svn/win32-x64/bin/svn.exe', source: 'bundled' })

    expect(
      await resolveSvn({
        platform: 'darwin',
        findOnPath: async () => null,
        findBundled: () => null
      })
    ).toBeNull()
  })
})
