import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { executeFinchTool } from '../../shared/finch-tools'
import { localWorkspace } from './finch-local-workspace'

it('preserves a concurrent edit made while Finch waits for approval', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'finch-approval-')))
  const file = join(root, 'note.txt')
  const signal = new AbortController().signal
  try {
    await writeFile(file, 'first draft')
    await expect(
      executeFinchTool(
        {
          id: 'edit',
          type: 'function',
          function: {
            name: 'edit',
            arguments: JSON.stringify({ path: 'note.txt', oldText: 'draft', newText: 'revision' })
          }
        },
        {
          workspace: localWorkspace(root, signal),
          signal,
          enabled: ['edit'],
          permissionMode: 'ask',
          async approve() {
            await writeFile(file, 'second draft')
            return true
          },
          async shell() {
            throw new Error('Unexpected command')
          }
        }
      )
    ).rejects.toThrow('Write refused: changed')
    expect(await readFile(file, 'utf8')).toBe('second draft')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
