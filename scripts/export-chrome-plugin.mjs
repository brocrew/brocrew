// Explicit local source export; never copies history, dependency folders or pushes a repository.
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { exportPluginRepository } from './plugin-source.mjs'
import { releaseTest, releaseWorkflow } from './plugin-release-files.mjs'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export function exportChromePlugin(destination) {
  exportPluginRepository(root, destination, 'chrome', {
    readme,
    releaseTest: releaseTest({ id: 'chrome', names }),
    workflow,
  })
}
const readme =
  '# Chrome plugin for BroCrew\n\nLets BroCrew’s agents use Google Chrome with its own separate profiles, on macOS (Apple silicon) and Windows (x64). It uses the Google Chrome installed on your computer. Install the plugin in BroCrew from Settings → Plugins; there is nothing to run and no key to enter.\n\nThis repository holds the plugin’s source, its tests, which use fake browsers, and its releases. The source is developed in [brocrew/brocrew](https://github.com/brocrew/brocrew), so please open issues and pull requests there.\n'
const names = ['chrome-darwin-arm64', 'chrome-win32-x64']
const workflow = releaseWorkflow({
  id: 'chrome',
  name: 'Chrome',
  releaseMinutes: 20,
  go: true,
  archives: names.map((one) => one + '.tar.gz'),
})
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  exportChromePlugin(path.resolve(process.argv[2] ?? ''))
