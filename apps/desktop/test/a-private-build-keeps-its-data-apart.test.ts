import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { pinTheDataFolder, placeAPrivateBuildApart } from '../src/main/data-folder'
import { closesAfterAnUpdateThatOpensNone, updateAtLaunch } from '../src/main/update-settings'

// A fictional Mac with an installed BroCrew, in a temporary folder.
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A machine whose appData already holds an installed BroCrew's workspace, and a bundle. */
function aMac(metadata: Record<string, unknown>, at?: string) {
  const root = at ?? mkdtempSync(join(tmpdir(), 'brocrew-private-build-'))
  if (at === undefined) roots.push(root)
  const appData = join(root, 'Application Support')
  mkdirSync(join(appData, '@brobot2', 'desktop'), { recursive: true })
  writeFileSync(join(appData, '@brobot2', 'desktop', 'brobot2.sqlite'), 'fictional')
  const bundle = join(root, 'bundle')
  mkdirSync(bundle)
  writeFileSync(
    join(bundle, 'package.json'),
    JSON.stringify({ name: '@brobot2/desktop', ...metadata }),
  )
  // As Electron keeps them: userData is fixed from the app's name at start and does not follow
  // a later appData; a path that is not there is refused.
  const paths = { appData, userData: join(appData, '@brobot2', 'desktop') }
  const set: [string, string][] = []
  const app = {
    isPackaged: true,
    getAppPath: () => bundle,
    getVersion: () => '0.0.0-fictional',
    getPath: (name: 'appData' | 'userData') => paths[name],
    setPath: (name: 'appData' | 'userData', path: string) => {
      if (!existsSync(path)) throw new Error(`Electron refuses ${path}`)
      paths[name] = path
      set.push([name, relative(root, path)])
    },
    commandLine: { hasSwitch: () => false },
  }
  return { root, appData, app, set, paths }
}

/** What index.ts does before anything else reads a path. */
function launch(app: ReturnType<typeof aMac>['app'], apart: boolean): void {
  if (apart) placeAPrivateBuildApart(app)
  const { settingsFile, updateReopenAtLaunch } = updateAtLaunch(app)
  if (updateReopenAtLaunch !== null) closesAfterAnUpdateThatOpensNone(settingsFile)
  pinTheDataFolder(app, updateReopenAtLaunch?.folders[0])
}

/** Every file and folder under `root`, with what would show a write. */
function everything(root: string): Map<string, string> {
  const found = new Map<string, string>()
  const walk = (folder: string) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      const stat = statSync(path)
      found.set(relative(root, path), `${stat.isDirectory() ? 'dir' : stat.size}:${stat.mtimeMs}`)
      if (stat.isDirectory()) walk(path)
    }
  }
  walk(root)
  return found
}

it('a build that names its own data root writes nothing under the installed BroCrew’s', () => {
  const mac = aMac({ brocrewAppData: 'BroCrew Preview' })
  const before = everything(mac.appData)

  launch(mac.app, true)

  const after = everything(mac.appData)
  const preview = 'BroCrew Preview'
  for (const [path, seen] of before) expect(after.get(path), path).toBe(seen)
  const written = [...after.keys()].filter((path) => !before.has(path))
  expect(written.length).toBeGreaterThan(0)
  expect(written.filter((path) => !path.startsWith(preview))).toEqual([])
  expect(mac.paths.userData).toBe(join(mac.appData, preview, '@brobot2', 'desktop'))
})

it('a released build reads and writes exactly what it does today', () => {
  // The same machine twice, since a workspace's claim is named after its folder's path.
  const today = aMac({})
  launch(today.app, false)
  const wroteToday = [...everything(today.appData).keys()].sort()
  rmSync(today.root, { recursive: true, force: true })
  mkdirSync(today.root)
  const released = aMac({}, today.root)
  launch(released.app, true)

  expect(released.set).toEqual(today.set)
  expect([...everything(released.appData).keys()].sort()).toEqual(wroteToday)
})

it('the app run from source keeps the machine’s own appData', () => {
  const mac = aMac({ brocrewAppData: 'BroCrew Preview' })
  placeAPrivateBuildApart({ ...mac.app, isPackaged: false })
  expect(mac.set).toEqual([])
})
