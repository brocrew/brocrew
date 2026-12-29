import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  bundledPackages,
  bundleServer,
  copyNotices,
  finalizePackage,
} from '../shared/package-archive.mjs'

const root = fileURLToPath(new URL('.', import.meta.url))
const supportFiles = [
  'base.css',
  'settings.css',
  'voices.css',
  'rpc.js',
  'settings-load-state.js',
  'voices.js',
]

/** Pure JavaScript: one archive per system, the same files in each. */
export const ELEVENLABS_TARGETS = Object.freeze([
  Object.freeze({ os: 'darwin', cpu: 'arm64' }),
  Object.freeze({ os: 'win32', cpu: 'x64' }),
])

export async function buildElevenLabsPackage(destination, sourceCommit, target) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sourceCommit ?? ''))
    throw new Error('Supply the frozen source commit')
  if (!['darwin-arm64', 'win32-x64'].includes(`${target.os}-${target.cpu}`))
    throw new Error('Supply a supported target')
  if (!path.isAbsolute(destination)) throw new Error('Use a fresh absolute output folder')
  fs.mkdirSync(destination, { mode: 0o700 })
  const payload = path.join(destination, 'package')
  fs.mkdirSync(payload)
  const { build } = await import('esbuild')
  const bundle = await bundleServer(build, root, payload)
  const ui = path.join(payload, 'ui')
  fs.cpSync(path.join(root, 'ui'), ui, { recursive: true })
  for (const file of supportFiles)
    fs.copyFileSync(path.join(root, '../shared/ui', file), path.join(ui, file))
  const packages = bundledPackages(root, bundle.metafile)
  copyNotices(path.join(payload, 'licenses'), packages)
  return finalizePackage({
    root,
    destination,
    sourceCommit,
    target,
    archiveName: 'elevenlabs.tar',
    receipt: { bundledPackages: packages.size },
  })
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [os, cpu] = (process.argv[3] ?? 'darwin-arm64').split('-')
  await buildElevenLabsPackage(process.argv[2], process.env.BROCREW_PLUGIN_SOURCE_COMMIT, {
    os,
    cpu,
  })
}
