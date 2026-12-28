export const BUNDLED_SVN_RESOURCE_DIR = 'svn'
export const BUNDLED_SVN_PLATFORMS = ['win32-x64'] as const

export type BundledSvnPlatform = (typeof BUNDLED_SVN_PLATFORMS)[number]
export type SvnExecutableSource = 'custom' | 'path' | 'bundled'

export type ResolvedSvn = {
  executable: string
  source: SvnExecutableSource
}

export type SvnGlobalSettings = {
  /** Optional absolute path to an svn executable; checked before PATH and bundled svn. */
  svnPath?: string
}

export function bundledSvnBinaryName(platform: string): 'svn.exe' | 'svn' {
  return platform.startsWith('win32-') ? 'svn.exe' : 'svn'
}

export function toBundledSvnPlatform(os: string, arch: string): BundledSvnPlatform | null {
  const candidate = `${os}-${arch}`
  return BUNDLED_SVN_PLATFORMS.find((platform) => platform === candidate) ?? null
}
