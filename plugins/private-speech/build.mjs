import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  bundledPackages,
  bundleServer,
  copyNotices,
  digest,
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

/** One archive per system, each with the engine's program for it. */
export const PRIVATE_SPEECH_TARGETS = Object.freeze([
  Object.freeze({ os: 'darwin', cpu: 'arm64' }),
  Object.freeze({ os: 'win32', cpu: 'x64' }),
])

/** On Windows the voices are too slow without a good graphics chip, so there it only hears. */
function withoutVoices(manifest) {
  const speaking = ['read-aloud', 'read-aloud-note', 'speaking']
  const kept = ({ id }) => !speaking.includes(id)
  manifest.hooks = manifest.hooks.filter(kept)
  manifest.ui.texts = manifest.ui.texts.filter(kept)
  manifest.permissions.resources = manifest.permissions.resources.filter(kept)
  manifest.permissions.description = manifest.permissions.description.replace(
    ', and agents can speak on it',
    '',
  )
}

/** `program` is the engine's program, made for the target by program/build.mjs. */
export async function buildPrivateSpeechPackage(
  destination,
  sourceCommit,
  target,
  program = process.env.BROCREW_ENGINE_PROGRAM,
) {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sourceCommit ?? ''))
    throw new Error('Supply the frozen source commit')
  if (!['darwin-arm64', 'win32-x64'].includes(`${target.os}-${target.cpu}`))
    throw new Error('Supply a supported target')
  if (!path.isAbsolute(program ?? ''))
    throw new Error("Supply the absolute path of the engine's program")
  if (!path.isAbsolute(destination)) throw new Error('Use a fresh absolute output folder')
  fs.mkdirSync(destination, { mode: 0o700 })
  const payload = path.join(destination, 'package')
  fs.mkdirSync(payload)
  const { build } = await import('esbuild')
  const speaks = target.os === 'darwin'
  const engineProgram = target.os === 'win32' ? 'speech-engine.exe' : 'speech-engine'
  fs.mkdirSync(path.join(payload, 'bin'))
  fs.copyFileSync(program, path.join(payload, 'bin', engineProgram))
  const programSha256 = digest(fs.readFileSync(program))
  const bundle = await bundleServer(build, root, payload, {
    define: { BROCREW_ENGINE_SHA256: JSON.stringify(programSha256) },
  })
  if (speaks) {
    fs.cpSync(path.join(root, 'voices'), path.join(payload, 'voices'), { recursive: true })
    const rules = 'text_processing_rs_bg.wasm'
    fs.copyFileSync(
      path.join(root, 'node_modules/@fluidinference/text-processing-rs', rules),
      path.join(payload, rules),
    )
  }
  const ui = path.join(payload, 'ui')
  fs.cpSync(path.join(root, 'ui'), ui, { recursive: true })
  for (const file of supportFiles)
    fs.copyFileSync(path.join(root, '../shared/ui', file), path.join(ui, file))
  const packages = bundledPackages(root, bundle.metafile)
  copyNotices(path.join(payload, 'licenses'), packages)
  fs.copyFileSync(
    path.join(root, 'program/llama.cpp-LICENSE'),
    path.join(payload, 'licenses/llama.cpp-LICENSE'),
  )
  return finalizePackage({
    root,
    destination,
    sourceCommit,
    target,
    archiveName: 'private-speech.tar',
    adapt: speaks ? undefined : withoutVoices,
    receipt: { bundledPackages: packages.size, programSha256 },
  })
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [os, cpu] = (process.argv[3] ?? 'darwin-arm64').split('-')
  await buildPrivateSpeechPackage(process.argv[2], process.env.BROCREW_PLUGIN_SOURCE_COMMIT, {
    os,
    cpu,
  })
}
