import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export async function assemblePluginRelease({ id, out, sourceCommit, targets, buildPackage }) {
  fs.mkdirSync(out)
  const metadata = JSON.parse(
    fs.readFileSync(path.join(root, 'plugins', id, 'catalogue-metadata.json'), 'utf8'),
  )
  const downloads = []
  let version, authors
  for (const target of targets) {
    const name = `${id}-${target.os}-${target.cpu}`
    const built = path.join(out, name)
    const release = await buildPackage(built, sourceCommit, target)
    version = release.version
    authors = release.authors
    const bytes = gzipSync(fs.readFileSync(path.join(built, `${id}.tar`)), { level: 9 })
    bytes[9] = 255
    fs.writeFileSync(path.join(out, name + '.tar.gz'), bytes)
    // The manifest on its own: BroCrew reads what a plugin is for before the archive is fetched.
    fs.copyFileSync(path.join(built, 'package/plugin.json'), path.join(out, name + '.json'))
    downloads.push({
      os: target.os,
      cpu: target.cpu,
      url: `https://github.com/brocrew/brocrew-plugin-${id}/releases/download/v${version}/${name}.tar.gz`,
      sha256: digest(bytes),
      bytes: bytes.length,
      compression: 'tar.gz',
      manifestSha256: release.manifestSha256,
    })
  }
  const entry = {
    id,
    name: metadata.name,
    description: metadata.description,
    version,
    authors,
    // A plugin that needs a newer app than the default says so in its own metadata.
    minAppVersion: metadata.minAppVersion ?? '0.2.20',
    sourceCommit,
    targets: downloads,
  }
  fs.writeFileSync(path.join(out, 'plugin-list-entry.json'), JSON.stringify(entry, null, 2) + '\n')
  return entry
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const id = process.argv[2]
  const sourceCommit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim()
  const builder = await import(`../plugins/${id}/build.mjs`)
  const released = {
    chrome: { targets: builder.CHROME_TARGETS, build: builder.buildChromePackage },
    whatsapp: {
      targets: builder.WHATSAPP_TARGETS,
      build: (built, commit, target) =>
        builder.buildWhatsAppPackage(built, commit, undefined, target),
    },
    google: { targets: builder.GOOGLE_RELEASE_TARGETS, build: builder.buildGooglePackage },
    elevenlabs: { targets: builder.ELEVENLABS_TARGETS, build: builder.buildElevenLabsPackage },
  }[id]
  await assemblePluginRelease({
    id,
    out: path.resolve(process.argv[3] ?? 'artifact'),
    sourceCommit,
    targets: released.targets,
    buildPackage: released.build,
  })
}
