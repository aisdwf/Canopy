const { execFileSync } = require('node:child_process')
const { chmodSync, existsSync } = require('node:fs')
const { join } = require('node:path')

const BUNDLED_SVN_RESOURCE_DIR = 'svn'
const BUNDLED_SVN_PLATFORMS = ['win32-x64']

function svnBinaryName(platform) {
  return platform.startsWith('win32-') ? 'svn.exe' : 'svn'
}

function bundledSvnExtraResources(projectDir = join(__dirname, '..')) {
  const entries = []
  for (const platform of BUNDLED_SVN_PLATFORMS) {
    const binDir = join(projectDir, 'resources', BUNDLED_SVN_RESOURCE_DIR, platform, 'bin')
    if (existsSync(join(binDir, svnBinaryName(platform)))) {
      entries.push({
        from: `resources/${BUNDLED_SVN_RESOURCE_DIR}/${platform}`,
        to: `${BUNDLED_SVN_RESOURCE_DIR}/${platform}`
      })
    }
  }
  const licensesDir = join(projectDir, 'resources', BUNDLED_SVN_RESOURCE_DIR, 'licenses')
  if (entries.length > 0 && existsSync(licensesDir)) {
    entries.push({
      from: `resources/${BUNDLED_SVN_RESOURCE_DIR}/licenses`,
      to: `${BUNDLED_SVN_RESOURCE_DIR}/licenses`
    })
  }
  return entries
}

function finalizePackagedSvn(resourcesDir, options = {}) {
  const requireBundled = process.env.ORCA_REQUIRE_BUNDLED_SVN === '1'
  const platform = options.platform === 'win32' && options.arch === 1 ? 'win32-x64' : null
  if (!platform) {
    return
  }
  const binaryPath = join(
    resourcesDir,
    BUNDLED_SVN_RESOURCE_DIR,
    platform,
    'bin',
    svnBinaryName(platform)
  )
  if (!existsSync(binaryPath)) {
    if (requireBundled) {
      throw new Error(`Packaged app is missing bundled svn: ${binaryPath}`)
    }
    return
  }
  chmodSync(binaryPath, 0o755)
  if (process.platform === 'win32') {
    const output = execFileSync(binaryPath, ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, PATH: join(process.env.SystemRoot || 'C:\\Windows', 'System32') }
    })
    if (
      !/\b1\.\d{2,}\.\d+/.test(output.split('\n')[0]) ||
      !output.includes('ra_serf') ||
      !output.includes('ra_svn')
    ) {
      throw new Error('Bundled SVN requires version 1.10+ with HTTP(S) and svn:// support')
    }
  }
}

module.exports = {
  BUNDLED_SVN_RESOURCE_DIR,
  BUNDLED_SVN_PLATFORMS,
  bundledSvnExtraResources,
  finalizePackagedSvn
}
