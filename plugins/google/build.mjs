import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundledPackages, bundleServer, finalizePackage } from '../shared/package-archive.mjs'

const root = path.dirname(fileURLToPath(import.meta.url))
const safeName = (value) => value.replace(/[^A-Za-z0-9_.-]/g, '-')
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n')
const isLicenseFile = (dir) => (entry) =>
  /^(LICENSE|LICENCE|COPYING|NOTICE|PATENTS)(\.|$)/i.test(entry) &&
  fs.statSync(path.join(dir, entry)).isFile()

/** Pure JavaScript: one archive per system, the same files in each. */
const TARGETS = Object.freeze([
  Object.freeze({ os: 'darwin', cpu: 'arm64' }),
  Object.freeze({ os: 'win32', cpu: 'x64' }),
])
/** What a release offers. The Windows build is made and verified but has not been run, so it waits. */
export const GOOGLE_RELEASE_TARGETS = Object.freeze([TARGETS[0]])

export async function buildGooglePackage(
  destination,
  sourceCommit = process.env.BROCREW_PLUGIN_SOURCE_COMMIT,
  target = TARGETS[0],
) {
  if (!/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(sourceCommit ?? ''))
    throw new Error('Supply the frozen source commit')
  const chosen = TARGETS.find((one) => one.os === target?.os && one.cpu === target?.cpu)
  if (!chosen) throw new Error('Supply a supported target')
  if (!path.isAbsolute(destination) || fs.existsSync(destination))
    throw new Error('Use a fresh absolute output folder')
  const payload = path.join(destination, 'package')
  fs.mkdirSync(payload, { recursive: true, mode: 0o700 })
  const { build } = await import('esbuild')
  const result = await bundleServer(build, root, payload)
  fs.cpSync(path.join(root, 'ui'), path.join(payload, 'ui'), { recursive: true })
  fs.cpSync(path.join(root, '../shared/ui'), path.join(payload, 'ui'), { recursive: true })
  const licenses = path.join(payload, 'licenses')
  fs.mkdirSync(licenses)
  const packages = bundledPackages(root, result.metafile)
  const notices = [...packages].map(([dir, meta]) => {
    for (const entry of fs.readdirSync(dir).filter(isLicenseFile(dir)))
      fs.copyFileSync(
        path.join(dir, entry),
        path.join(licenses, [safeName(meta.name), meta.version, safeName(entry)].join('-')),
      )
    return { name: meta.name, version: meta.version, license: meta.license ?? 'See license files' }
  })
  writeJson(
    path.join(licenses, 'dependencies.json'),
    notices.sort((a, b) => a.name.localeCompare(b.name, 'en')),
  )
  writeJson(path.join(payload, 'package.json'), {
    name: '@brocrew/google-plugin',
    version: JSON.parse(fs.readFileSync(path.join(root, 'manifest-template.json'))).version,
    type: 'module',
  })
  return finalizePackage({
    root,
    destination,
    sourceCommit,
    target: chosen,
    archiveName: 'google.tar',
    receipt: { bundledPackages: packages.size },
  })
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [os, cpu] = (process.argv[3] ?? 'darwin-arm64').split('-')
  await buildGooglePackage(process.argv[2], undefined, { os, cpu })
}
