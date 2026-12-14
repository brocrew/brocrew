// Explicit local source export; never copies history, dependency folders or pushes a repository.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { exportPluginRepository } from './plugin-source.mjs'
import { releaseTest as releaseTestFor, releaseWorkflow } from './plugin-release-files.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function exportGooglePlugin(destination) {
  exportPluginRepository(root, destination, 'google', { readme, releaseTest, workflow })
}
const readme =
  '# Google plugin for BroCrew\n\nThis repository is a clean source export of the Google plugin maintained and integration-tested with BroCrew. It contains no app history, no Google sign-in and no mail or files. Its release workflow builds the archive for macOS arm64, runs the tests against made-up mailboxes and Drives, and emits the entry for BroCrew’s plugin list. Users install from Settings → Plugins and sign in with Google in their own browser; they run no commands and supply no key or token.\n\nThe Google client id and secret of BroCrew’s Desktop-app client are not in this source. The release workflow takes them from one repository secret and builds them into the archive. Google says a Desktop app’s secret is not confidential, and the archive is public.\n'
const names = ['google-darwin-arm64']
const requireClient = `it.skipIf(!folder || !process.env.BROCREW_GOOGLE_REQUIRE_CLIENT)('builds the Google client into the archive', () => {
  const client = JSON.parse(fs.readFileSync('plugins/google/oauth-client.json', 'utf8'))
  for (const name of names) {
    const server = fs.readFileSync(path.join(folder!, name, 'package/server.mjs'), 'utf8')
    // True or false only, so a failure does not print the whole server into the log.
    expect(Boolean(client.clientId)).toBe(true)
    expect(Boolean(client.clientSecret)).toBe(true)
    expect(server.includes(client.clientId)).toBe(true)
    expect(server.includes(client.clientSecret)).toBe(true)
  }
})
`
const releaseTest = releaseTestFor({ id: 'google', names, extra: requireClient })
const workflow = releaseWorkflow({
  id: 'google',
  name: 'Google',
  releaseMinutes: 20,
  afterTypecheck: '      - run: npm test -- plugins/google/test\n',
  beforeBuild: `      - name: Put the Google client in the source
        env:
          GOOGLE_OAUTH_CLIENT: \${{ secrets.GOOGLE_OAUTH_CLIENT }}
        run: |
          jq -e '{clientId: .installed.client_id, clientSecret: .installed.client_secret}' <<<"$GOOGLE_OAUTH_CLIENT" > plugins/google/oauth-client.json
`,
  test: 'npm test -- release-test',
  testEnv: "          BROCREW_GOOGLE_REQUIRE_CLIENT: '1'\n",
  archives: names.map((one) => one + '.tar.gz'),
})
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportGooglePlugin(path.resolve(process.argv[2] ?? ''))
