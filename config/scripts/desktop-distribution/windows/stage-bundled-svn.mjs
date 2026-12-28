import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../../../..')
const TARGET_ROOT = join(ROOT, 'resources', 'svn', 'win32-x64')
const TARGET_BIN = join(TARGET_ROOT, 'bin')
const TARGET_LICENSES = join(ROOT, 'resources', 'svn', 'licenses')

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--from-dir' && argv[i + 1]) {
      args.fromDir = argv[++i]
    } else if (flag === '--from-zip' && argv[i + 1]) {
      args.fromZip = argv[++i]
    } else if (flag === '--sha256' && argv[i + 1]) {
      args.sha256 = argv[++i]
    } else {
      throw new Error(`Unknown or incomplete argument: ${flag}`)
    }
  }
  return args
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function findSvnBinDir(dir) {
  const queue = [dir]
  while (queue.length > 0) {
    const current = queue.shift()
    const entries = readdirSync(current, { withFileTypes: true })
    if (entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === 'svn.exe')) {
      return current
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        queue.push(join(current, entry.name))
      }
    }
  }
  return null
}

function collectLicenseFiles(searchRoots) {
  const found = []
  const seen = new Set()
  const licenseName = /^(license|notice|copying|readme|third[-_]?party)(\..+)?$/i
  for (const root of searchRoots) {
    if (!root || !existsSync(root)) {
      continue
    }
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isFile()) {
        continue
      }
      if (!licenseName.test(entry.name) && !entry.name.toLowerCase().endsWith('-license.txt')) {
        continue
      }
      const full = join(root, entry.name)
      const key = entry.name.toLowerCase()
      if (!seen.has(key)) {
        seen.add(key)
        found.push(full)
      }
    }
  }
  return found
}

function findCaBundle(searchRoots) {
  for (const root of searchRoots) {
    if (!root || !existsSync(root)) {
      continue
    }
    for (const rel of ['ca-bundle.crt', 'curl-ca-bundle.crt', join('etc', 'ssl', 'cert.pem')]) {
      const candidate = join(root, rel)
      if (existsSync(candidate) && statSync(candidate).isFile()) {
        return candidate
      }
    }
  }
  return null
}

async function extractZip(url, expectedSha256) {
  if (!/^[a-f0-9]{64}$/i.test(expectedSha256 ?? '')) {
    throw new Error('A 64-character hex SHA-256 digest (--sha256) is required with --from-zip.')
  }
  const work = mkdtempSync(join(tmpdir(), 'canopy-svn-'))
  const zipPath = join(work, 'svn.zip')
  const extractDir = join(work, 'unpacked')
  mkdirSync(extractDir, { recursive: true })
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120000) })
  if (!response.ok) {
    throw new Error(`Failed to download SVN archive (${response.status}): ${url}`)
  }
  writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()))
  const actual = sha256File(zipPath)
  if (actual.toLowerCase() !== expectedSha256.toLowerCase()) {
    rmSync(work, { recursive: true, force: true })
    throw new Error(`SHA-256 mismatch for ${url}: expected ${expectedSha256}, got ${actual}`)
  }
  const result =
    process.platform === 'win32'
      ? spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath '${zipPath.replaceAll("'", "''")}' -DestinationPath '${extractDir.replaceAll("'", "''")}' -Force`
          ],
          { stdio: 'inherit' }
        )
      : spawnSync('unzip', ['-q', zipPath, '-d', extractDir], { stdio: 'inherit' })
  if (result.error || result.status !== 0) {
    rmSync(work, { recursive: true, force: true })
    throw new Error('Failed to extract SVN archive.')
  }
  return { work, extractDir }
}

function isClientRuntimeFile(name) {
  const lower = name.toLowerCase()
  return lower === 'svn.exe' || lower.endsWith('.dll')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const fromDir = args.fromDir ?? process.env.CANOPY_SVN_SOURCE_DIR
  const fromZip = args.fromZip ?? process.env.CANOPY_SVN_ZIP_URL
  const sha256 = args.sha256 ?? process.env.CANOPY_SVN_ZIP_SHA256
  if (!fromDir && !fromZip) {
    throw new Error(
      'Provide --from-dir <svn-bin-dir> or --from-zip <url> --sha256 <hex> (or CANOPY_SVN_* env vars).'
    )
  }
  let tempWork = null
  let searchRoot = fromDir ? resolve(fromDir) : ''
  try {
    if (fromZip) {
      const extracted = await extractZip(fromZip, sha256)
      tempWork = extracted.work
      searchRoot = extracted.extractDir
    }
    const binDir = findSvnBinDir(searchRoot)
    if (!binDir) {
      throw new Error(`Could not find svn.exe under ${searchRoot}`)
    }
    rmSync(TARGET_ROOT, { recursive: true, force: true })
    rmSync(TARGET_LICENSES, { recursive: true, force: true })
    mkdirSync(TARGET_BIN, { recursive: true })

    let fileCount = 0
    let totalBytes = 0
    for (const entry of readdirSync(binDir, { withFileTypes: true })) {
      if (!entry.isFile() || !isClientRuntimeFile(entry.name)) {
        continue
      }
      const source = join(binDir, entry.name)
      const dest = join(TARGET_BIN, entry.name)
      copyFileSync(source, dest)
      fileCount += 1
      totalBytes += statSync(dest).size
    }

    const searchRoots = [binDir, dirname(binDir), searchRoot]
    const caBundle = findCaBundle(searchRoots)
    if (caBundle) {
      const dest = join(TARGET_ROOT, 'ca-bundle.crt')
      copyFileSync(caBundle, dest)
      fileCount += 1
      totalBytes += statSync(dest).size
    }

    const licenses = collectLicenseFiles(searchRoots)
    if (licenses.length > 0) {
      mkdirSync(TARGET_LICENSES, { recursive: true })
      for (const file of licenses) {
        const dest = join(TARGET_LICENSES, file.split(/[\\/]/).pop())
        copyFileSync(file, dest)
      }
    }

    const exeHash = sha256File(join(TARGET_BIN, 'svn.exe'))
    const mb = (totalBytes / (1024 * 1024)).toFixed(2)
    console.log(
      `Staged bundled SVN client: ${fileCount} files (${mb} MB), licenses: ${licenses.length}, svn.exe sha256: ${exeHash}`
    )
  } finally {
    if (tempWork) {
      rmSync(tempWork, { recursive: true, force: true })
    }
  }
}

await main()
