import { loadWindowsNativeRegistry } from './windows-native-registry'

// electron-builder's APP_GUID: UUID v5 of the app id, the same for every channel.
const INSTALL_KEY = 'Software\\d6d79581-0bf8-5a7d-b2e6-04dc207ae6e2'

/** Folders the Windows installer registered, which a user can choose; empty when unreadable. */
export function windowsRegisteredInstallDirectories(): string[] {
  try {
    const registry = loadWindowsNativeRegistry()
    return [registry.HK.CU, registry.HK.LM].flatMap((root) => {
      try {
        const location = registry.getRegistryKey(root, INSTALL_KEY)?.InstallLocation?.value
        return typeof location === 'string' && location ? [location] : []
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}
