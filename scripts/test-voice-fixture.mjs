import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const binary = join(root, 'apps/desktop/resources/voice', process.arch, 'brocrew-voice')
const fixture = join(root, 'apps/desktop/test/fixtures/voice/fictional.wav')
if (process.platform !== 'darwin') {
  console.log('SKIP: the Apple engine requires macOS.')
  process.exit(77)
}
const preflight = spawnSync(binary, ['--preflight'], {
  encoding: 'utf8',
  timeout: 10_000,
  maxBuffer: 32_768,
})
if (preflight.error || preflight.status !== 0)
  throw new Error('The voice helper preflight failed. Build it first.')
const capability = JSON.parse(preflight.stdout.trim())
if (capability.authorization !== 'authorized') {
  console.log(
    `SKIP: ${capability.error === 'local' ? 'local English recognition is unavailable' : 'speech permission has not already been granted'}; no permission requested.`,
  )
  process.exit(77)
}
const folder = mkdtempSync(join(tmpdir(), 'brocrew-voice-fixture-'))
const text = join(folder, 'text.txt')
try {
  // Its input stays open while it works: the helper ends with whoever started it.
  const run = spawn(binary, ['--file', fixture, text, 'en-US'], {
    stdio: ['pipe', 'pipe', 'inherit'],
    timeout: 60_000,
  })
  let said = ''
  for await (const part of run.stdout) said += part
  if (!said.includes('"written"')) throw new Error(`Local fixture recognition failed: ${said}`)
  const heard = readFileSync(text, 'utf8')
  if (!/purple robot/i.test(heard) || !/paper stars/i.test(heard))
    throw new Error('The local fixture did not recognize the fictional phrase.')
} finally {
  rmSync(folder, { recursive: true, force: true })
}
console.log(
  'PASS: Apple on-device recognition transcribed the fictional WAV; no microphone opened.',
)
