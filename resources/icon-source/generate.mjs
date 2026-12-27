import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  buildWindowsIcoFromPng,
  cropImage,
  decodePng,
  encodePng,
  findOpaqueBounds,
  resizeImage,
  squareWithMargin
} from '../../config/scripts/desktop-distribution/windows/trim-windows-icon-source.mjs'

const resources = resolve(import.meta.dirname, '..')
const source = decodePng(readFileSync(join(import.meta.dirname, 'canopy.png')))
const tile = cropImage(source, findOpaqueBounds(source))
const macMargin = (1 - 824 / 1024) / 2

function writePng(file, image, size) {
  const png = encodePng(resizeImage(image, size, size))
  writeFileSync(join(resources, file), png)
  return png
}

const desktop = squareWithMargin(tile)
const mac = squareWithMargin(tile, macMargin)
const png = writePng('build/icon.png', desktop, 1024)
writeFileSync(join(resources, 'build/icon.ico'), buildWindowsIcoFromPng(png))
writePng('icon.png', desktop, 256)
writePng('icon-dev.png', desktop, 256)
writePng('icon-dev-mac.png', mac, 256)

// Keep the existing appearance preference IDs for saved profiles.
const dawn = { ...tile, data: Buffer.from(tile.data) }
const blue = { ...tile, data: Buffer.from(tile.data) }
const mark = { ...tile, data: Buffer.alloc(tile.data.length) }
for (let i = 0; i < tile.data.length; i += 4) {
  const [r, g, b, alpha] = tile.data.subarray(i, i + 4)
  dawn.data.set([g, b, r], i)
  blue.data.set([r, b, g], i)
  // Separate the mint glyph from the dark tile for a monochrome template.
  mark.data[i + 3] = alpha * Math.max(0, Math.min(1, (g - 65) / 175))
}
writePng('app-icons/orca-watercolor.png', squareWithMargin(dawn), 512)
writePng('app-icons/orca-watercolor-mac.png', squareWithMargin(dawn, macMargin), 512)
writePng('app-icons/orca-blue.png', squareWithMargin(blue, macMargin), 512)
const template = squareWithMargin(cropImage(mark, findOpaqueBounds(mark)))
writePng('tray/orca-menu-barTemplate.png', template, 16)
writePng('tray/orca-menu-barTemplate@2x.png', template, 32)

if (process.platform === 'darwin') {
  const dir = mkdtempSync(join(tmpdir(), 'canopy-'))
  try {
    const iconset = join(dir, 'icon.iconset')
    mkdirSync(iconset)
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const file = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`
        const pixels = size * scale
        const image = size <= 32 ? desktop : mac
        writeFileSync(join(iconset, file), encodePng(resizeImage(image, pixels, pixels)))
      }
    }
    execFileSync('iconutil', ['-c', 'icns', iconset, '-o', join(resources, 'build/icon.icns')])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
