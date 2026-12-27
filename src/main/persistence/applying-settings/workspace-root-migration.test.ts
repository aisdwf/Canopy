import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { getDefaultSettings } from '../../../shared/orca-profiles/constants'
import { normalizeLoadedWorkspaceDirSetting } from './terminal-settings-migrations'
import { getDefaultCreateProjectParent } from '../../runtime/repositories/default-create-project-parent'

it('moves the old stock layout out of Orca without claiming its checkouts or changing custom paths', () => {
  const home = homedir()
  const defaults = getDefaultSettings(home)
  const migrate = (workspaceDir: string) =>
    normalizeLoadedWorkspaceDirSetting({ workspaceDir }, defaults)
  const migrated = migrate(join(home, 'orca', 'workspaces'))
  expect(migrated).toEqual({ workspaceDir: join(home, 'canopy', 'workspaces') })
  expect(getDefaultCreateProjectParent(migrated)).toBe(join(home, 'canopy', 'projects'))
  const custom = join(home, 'orca', 'workspaces', 'custom')
  expect(migrate(custom)).toEqual({ workspaceDir: custom })
})
