#!/usr/bin/env bash
# On Apple Silicon, build the current commit in a disposable Ubuntu x64 container.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export ORCA_BACKGROUND_LAUNCH=1
stage=$(mktemp -d /tmp/canopy-linux.XXXXXXXX)
started=false
cleanup() {
  rm -rf "$stage"
  if [[ "$started" == true ]] && running=$(container list -q) && [[ -z "$running" ]]; then
    container system stop
  fi
}
trap cleanup EXIT

# Keep Git metadata for the bundled skills, and keep the macOS checkout out of the container.
git clone -q --no-local --no-checkout --depth 1 --no-tags . "$stage/source"
commit=$(git -C "$stage/source" rev-parse HEAD)
name="Canopy-${commit:0:8}-linux-x86_64.AppImage"
git -C "$stage/source" show HEAD:src/shared/node-runtime/node-runtime-pin.ts > "$stage/pin.ts"
(
  cd "$stage"
  node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --input-type=module > node-info <<'NODE'
import { nodeRuntimeAsset, nodeRuntimeReleaseUrl } from './pin.ts'
const asset = nodeRuntimeAsset('linux-x64-glibc')
console.log(nodeRuntimeReleaseUrl(asset.source, asset.archive), asset.archiveSha256)
NODE
  read -r url digest < node-info
  curl -fLsS --http1.1 --retry 3 --retry-all-errors --connect-timeout 20 --max-time 600 "$url" -o node.tar.gz
  printf '%s  node.tar.gz\n' "$digest" | shasum -a 256 -c -
)

cat > "$stage/build.sh" <<'LINUX'
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive TZ=Etc/UTC
export ORCA_BACKGROUND_LAUNCH=1 ORCA_PNPM_GLOBAL_VIRTUAL_STORE=0 ORCA_CLI_BUILD_COMPILER=bun
export ORCA_CI_MAIN_SOURCEMAPS=0
export NODE_OPTIONS=--max-old-space-size=5120 RAYON_NUM_THREADS=4 CARGO_BUILD_JOBS=3
export PATH="/root/.cargo/bin:/usr/local/bin:$PATH"
apt-get -o Acquire::Retries=3 update
apt-get -o Acquire::Retries=3 install -y --no-install-recommends \
  ca-certificates curl xz-utils unzip zip git python3 build-essential pkg-config file \
  libwayland-dev libgtk-3-0 libasound2 libnss3 libgbm1 libxss1 libx11-xcb1 libxshmfence1 \
  libxtst6 xvfb xclip xauth libsecret-1-0 fonts-dejavu-core libnotify4 libdrm2

git clone -q --no-hardlinks /stage/source /work
cd /work
export ORCA_BUILD_COMMIT
ORCA_BUILD_COMMIT=$(git rev-parse HEAD)
tar -xzf /stage/node.tar.gz --strip-components=1 -C /usr/local
corepack enable pnpm
curl -fLsS --http1.1 --retry 3 --connect-timeout 20 --max-time 600 \
  https://static.rust-lang.org/rustup/archive/1.29.4/x86_64-unknown-linux-gnu/rustup-init -o /tmp/rustup-init
printf '%s  /tmp/rustup-init\n' dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13 | sha256sum -c -
chmod +x /tmp/rustup-init
/tmp/rustup-init -y --profile minimal --no-modify-path --default-toolchain 1.101.0 --target x86_64-unknown-linux-musl

CI=true pnpm install --frozen-lockfile --ignore-scripts
pnpm rebuild bun
CI=true pnpm -C mobile install --frozen-lockfile
node node_modules/electron/install.js
export npm_config_nodedir=/usr/local npm_config_node_gyp=/work/node_modules/node-gyp/bin/node-gyp.js
pnpm run postinstall

# The native builders normally start another Ubuntu 20.04 container. Run their commands here.
node --input-type=module <<'NODE'
import { spawnSync } from 'node:child_process'
import { buildWaylandClipboard } from './config/scripts/native-build/linux/build-wayland-clipboard.mjs'
import { buildProviderExec } from './config/scripts/native-build/posix/build-provider-exec.mjs'
import { buildJournalFileLock } from './config/scripts/native-build/build-journal-file-lock.mjs'
import { buildWorktreeCowClone } from './config/scripts/native-build/build-worktree-cow-clone.mjs'

function runInToolchain(program, args) {
  const options = { stdio: 'inherit' }
  if (program !== 'docker') return spawnSync(program, args, options)
  if (args[0] === 'build') {
    const packages = ['build-essential', 'libwayland-dev', 'libgtk-3-0', 'xvfb', 'xclip']
    return spawnSync('dpkg-query', ['-W', ...packages], options)
  }
  const shell = args.indexOf('sh')
  if (args[0] !== 'run' || shell < 0 || args[shell + 1] !== '-ec') {
    throw new Error('Unrecognized native toolchain invocation: ' + args.join(' '))
  }
  const source = args.find(arg => arg.endsWith(':/source:ro')).split(':')[0]
  const output = args.find(arg => arg.endsWith(':/output')).split(':')[0]
  const script = args[shell + 2].replaceAll('/source/', source + '/').replaceAll('/output/', output + '/')
  return spawnSync('sh', ['-ec', script, ...args.slice(shell + 3)], options)
}

function run({ program, args }) {
  const result = runInToolchain(program, args)
  return { code: result.status, stderr: result.error?.message ?? '', stdout: '' }
}
buildWaylandClipboard({ run: runInToolchain })
buildProviderExec({ target: 'linux-x64', run: runInToolchain })
const desktop = { glibcFloor: 'desktop', run }
buildJournalFileLock('/work/native/journal-file-lock/.build/x64/journal-file-lock', 'x64', desktop)
buildWorktreeCowClone('/work/native/worktree-cow-clone/.build/x64/orca-worktree-cow-clone', 'x64', desktop)
NODE

node config/scripts/native-build/build-orca-terminal-host.mjs
node config/scripts/native-build/build-orca-sidecar.mjs
pnpm run build:desktop:assets
pnpm run ensure:electron-runtime
# The upstream static runtime verifier recognizes this filename before the final rename.
ORCA_REUSE_PREPARED_NATIVE_RUNTIME=1 pnpm exec electron-builder \
  --config config/electron-builder.config.cjs --linux AppImage --x64 --publish never \
  --config.electronDist=/work/node_modules/electron/dist
cp dist/canopy-linux.AppImage /stage/result.AppImage
LINUX

if ! container list -q >/dev/null 2>&1; then
  container system start --disable-kernel-install
  started=true
fi
container run --rm --platform linux/amd64 --rosetta --cpus 6 --memory 10g \
  -v "$stage:/stage" docker.io/library/ubuntu:20.04 bash /stage/build.sh
mkdir -p dist
install -m 755 "$stage/result.AppImage" "$stage/$name"
mv -f "$stage/$name" "dist/$name"
shasum -a 256 "dist/$name"
