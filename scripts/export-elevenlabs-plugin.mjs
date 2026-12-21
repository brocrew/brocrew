// Explicit local source export; never copies history, dependency folders or pushes a repository.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { exportPluginRepository } from './plugin-source.mjs'
import { releaseTest as releaseTestFor, releaseWorkflow } from './plugin-release-files.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function exportElevenLabsPlugin(destination) {
  exportPluginRepository(root, destination, 'elevenlabs', { readme, releaseTest, workflow })
}
const readme =
  '# ElevenLabs speech plugin for BroCrew\n\nThis repository is a clean source export of the ElevenLabs plugin maintained and integration-tested with BroCrew. It contains no app history, no key and no audio. Its release workflow builds the archives for macOS arm64 and Windows x64, runs the tests against a made-up ElevenLabs, and emits the entry for BroCrew’s plugin list. People install it from Settings → Plugins and enter their own ElevenLabs key on its page; they run no commands.\n\nThe text agents send to speak goes to ElevenLabs and uses credits on the person’s own account. Playback and the built-in intro voice on Windows have not been run on a real Windows PC.\n'
const names = ['elevenlabs-darwin-arm64', 'elevenlabs-win32-x64']
const releaseTest = releaseTestFor({ id: 'elevenlabs', names })
const workflow = releaseWorkflow({
  id: 'elevenlabs',
  name: 'ElevenLabs',
  releaseMinutes: 20,
  afterTypecheck: '      - run: npm test -- plugins/elevenlabs/test\n',
  test: 'npm test -- release-test',
  archives: names.map((one) => one + '.tar.gz'),
})
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportElevenLabsPlugin(path.resolve(process.argv[2] ?? ''))
