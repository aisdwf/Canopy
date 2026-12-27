import { join } from 'node:path'
import { expect, it } from 'vitest'
import { resolveSettingsFilePath } from './settings-file-path'

it('keeps desktop settings in the existing Canopy profile across upgrades', () => {
  const installed = join('/', 'home', 'ada', '.config', 'Canopy')
  expect(resolveSettingsFilePath(installed)).toBe(join(installed, 'settings.json'))
  expect(resolveSettingsFilePath(installed, 'work')).toBe(
    join(installed, 'profiles', 'work', 'settings.json')
  )
})
