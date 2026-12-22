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
  '# WhatsApp plugin for BroCrew\n\nLets BroCrew’s agents read your WhatsApp chats when you allow it, and send to the groups you choose, on macOS (Apple silicon) and Windows (x64). Install it in BroCrew from Settings → Plugins and link your phone by scanning a QR code.\n\nThis repository holds the plugin’s source, its tests, which use a fake bridge and made-up chats, and its releases. The source is developed in [brocrew/brocrew](https://github.com/brocrew/brocrew), so please open issues and pull requests there.\n\nThe plugin’s own notes are in `plugins/whatsapp/README.md`; the copied code’s MIT notice is in `plugins/whatsapp/bridge/UPSTREAM-LICENSE`.\n'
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
