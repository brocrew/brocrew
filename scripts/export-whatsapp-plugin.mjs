// Explicit local source export; never copies history, dependency folders or pushes a repository.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { exportPluginRepository } from './plugin-source.mjs'
import { releaseTest as releaseTestFor, releaseWorkflow } from './plugin-release-files.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function exportWhatsAppPlugin(destination) {
  exportPluginRepository(root, destination, 'whatsapp', { readme, releaseTest, workflow })
}
const readme =
  '# WhatsApp plugin for BroCrew\n\nThis repository is a clean source export of the WhatsApp plugin maintained and integration-tested with BroCrew. It contains no app history, no WhatsApp session and no messages. Its release workflow builds reproducible archives for macOS arm64 and Windows x64 with Go 1.27.2 and no cgo, runs the tests with a fake bridge and made-up chats, and emits the entry for BroCrew’s plugin list. Users install from Settings → Plugins and link a phone by scanning a QR code; they run no commands and supply no key or token.\n\nBroCrew installs the archive for its own system; on Windows that needs an app whose plugin host runs plugins there. The plugin’s own notes are in `plugins/whatsapp/README.md`; the copied code’s MIT notice is in `plugins/whatsapp/bridge/UPSTREAM-LICENSE`.\n'
const names = ['whatsapp-darwin-arm64', 'whatsapp-win32-x64']
const releaseTest = releaseTestFor({ id: 'whatsapp', names })
const workflow = releaseWorkflow({
  id: 'whatsapp',
  name: 'WhatsApp',
  releaseMinutes: 30,
  go: true,
  afterTypecheck: `      - run: go vet ./... && go test ./... && GOOS=windows GOARCH=amd64 go vet ./...
        working-directory: plugins/whatsapp/bridge
        env:
          CGO_ENABLED: '0'
          GOTOOLCHAIN: local
`,
  build: 'BROCREW_GO="$(command -v go)" npm run build -- artifact',
  archives: names.map((one) => one + '.tar.gz'),
})
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportWhatsAppPlugin(path.resolve(process.argv[2] ?? ''))
