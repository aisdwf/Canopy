import { join } from 'node:path'
import { DEFAULT_LOCAL_ORCA_PROFILE_ID } from '../../shared/orca-profiles/orca-profiles'
import { SETTINGS_FILE_NAME } from '../../shared/settings/settings-file/settings-file-types'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'

// Keep each desktop profile's existing settings alongside its own data.
export function resolveSettingsFilePath(
  userDataPath: string,
  profileId: string = DEFAULT_LOCAL_ORCA_PROFILE_ID
): string {
  const root =
    profileId === DEFAULT_LOCAL_ORCA_PROFILE_ID
      ? userDataPath
      : getOrcaProfileDirectory(profileId, userDataPath)
  return join(root, SETTINGS_FILE_NAME)
}
