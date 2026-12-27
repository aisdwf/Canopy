import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installFakeAppEnvironment } from '../../../config/scripts/test-runtime/environment/vitest-host-ports-setup'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState,
  writeDataFile
} from './persistence-test-harness'
import { getUnavailableKeybindingActionIds } from '../../shared/keybindings/keybinding-feature-gates'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: { isEncryptionAvailable: () => false }
}))

describe('workspace board availability', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-workspace-board-cohort-'))
    installFakeAppEnvironment({ getPath: () => testState.dir })
  })

  afterEach(async () => {
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('keeps the board available after a new profile saves its first project', async () => {
    const fresh = createStore()
    expect(fresh.getSettings().workspaceBoardAvailable).toBe(true)
    fresh.addRepo(makeRepo())
    await fresh.flushAsync()
    await closeTestStores()
    expect(createStore().getSettings().workspaceBoardAvailable).toBe(true)
  })

  it('restores the board and its shortcuts for profiles that hid it during rollout', async () => {
    writeDataFile({
      schemaVersion: 1,
      repos: [],
      worktreeMeta: {},
      settings: { workspaceBoardAvailable: false, experimentalAgentDashboardPopout: true },
      ui: {},
      githubCache: { pr: {}, issue: {} },
      workspaceSession: {}
    })
    const store = createStore()
    expect(store.getSettings()).toMatchObject({
      workspaceBoardAvailable: true,
      experimentalAgentDashboardPopout: false
    })
    expect(getUnavailableKeybindingActionIds(store.getSettings())).not.toContain(
      'workspace.openBoard'
    )
    store.updateSettings({ workspaceBoardAvailable: false, experimentalAgentDashboardPopout: true })
    await store.flushAsync()
    await closeTestStores()
    expect(createStore().getSettings()).toMatchObject({
      workspaceBoardAvailable: true,
      experimentalAgentDashboardPopout: false
    })
  })
})
