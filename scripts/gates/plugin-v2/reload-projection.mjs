// Source-only composition; no module is imported or app launched by this file.
import fs from 'node:fs'
import path from 'node:path'
import { projectBuild } from '../plugin-packaged/contract.mjs'
import { demand, once, hash, readFile, below } from './contract.mjs'
import { authorizeReloadRequest } from './reload-authorize.mjs'

export const RELOAD_MARKER = 'plugin-reload-main-app-gate-only'
export const RELOAD_CHANNEL = 'plugin-v2-reload-gate'
const names = ['contract.mjs', 'controlled-sdk.mjs', 'fixture.mjs', 'main-app-controller.mjs']

export function projectReload(repo, { root, token, appData, browser, modules }) {
  demand(fs.realpathSync.native(root) === root && below(root, repo) && /^[a-f0-9]{64}$/.test(token))
  // The module manifest is separately frozen/reviewed; nulls cannot produce a package.
  demand(Array.isArray(modules) && modules.length === names.length)
  demand(new Set(modules.map((m) => m.name)).size === names.length)
  const contents = new Map()
  for (const m of modules) {
    demand(names.includes(m.name) && path.isAbsolute(m.source) && /^[a-f0-9]{64}$/.test(m.sha256))
    const bytes = readFile(m.source, 1024 * 1024)
    demand(bytes.length === m.bytes && hash(bytes) === m.sha256)
    contents.set(m.name, bytes)
  }
  const mainPath = path.join(repo, 'apps/desktop/src/main/index.ts')
  const appWindowPath = path.join(repo, 'apps/desktop/src/main/app-window.ts')
  const compositionPath = path.join(repo, 'apps/desktop/src/main/runtime-host-composition.ts')
  const preloadPath = path.join(repo, 'apps/desktop/src/preload/index.ts')
  const vitePath = path.join(repo, 'apps/desktop/electron.vite.config.ts')
  const sources = [mainPath, preloadPath, vitePath]
  // Earlier staged sources kept host composition and the normal window in index.ts.
  for (const file of [compositionPath, appWindowPath]) {
    if (fs.existsSync(file)) sources.push(file)
  }
  const originals = new Map(sources.map((p) => [p, readFile(p).toString()]))
  const destination = path.join(repo, 'scripts/gates/plugin-reload')
  demand(!fs.existsSync(destination))
  const projected = projectBuild(
    originals.get(mainPath),
    originals.get(compositionPath) ?? null,
    appData,
    browser,
  )
  let entry = projected.entry
  let appWindow = originals.get(appWindowPath)
  let composition = projected.composition ?? entry
  const provider = path.join(
    path.dirname(appData),
    'repo/scripts/gates/plugin-packaged/provider-fixture.mjs',
  )
  // projectBuild assumes a repo sibling; this dedicated clone binds its actual path explicitly.
  composition = once(
    composition,
    JSON.stringify(provider),
    JSON.stringify(
      path.join(repo, 'scripts/gates/plugin-packaged/provider-fixture.mjs').replaceAll('\\', '/'),
    ),
  )
  const reloadRuntime = `(provider === 'claude' ? createReloadGateRuntime({ownedRoot:${JSON.stringify(root)}}) : (()=>{throw new Error('Reload gate is Claude only')})())`
  // A session's runtime comes from the provider's launch preparation, so that is where the
  // reload runtime goes in.
  composition = once(
    composition,
    `runtime: new PackagedGateRuntime(provider, ${JSON.stringify(path.dirname(appData))}) })`,
    `runtime: ${reloadRuntime} })`,
  )
  const reloadImports = `// ${RELOAD_MARKER}\nimport * as reloadGateFs from 'node:fs';\nimport {createReloadGateRuntime,bindReloadGateHost,reloadGateCommand} from ${JSON.stringify(path.join(destination, 'main-app-controller.mjs').replaceAll('\\', '/'))};\n`
  composition = once(
    composition,
    "import { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'",
    `${reloadImports}import { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'`,
  )
  if (projected.composition === null) entry = composition
  else
    entry = once(
      entry,
      "import { RuntimeHost } from './runtime/runtime-host'",
      `${reloadImports}import { RuntimeHost } from './runtime/runtime-host'`,
    )
  entry = once(
    entry,
    `            /* packaged-plugin-gate-only */ fixtureSource: ${JSON.stringify(path.join(appData, 'repo-fixture'))},\n`,
    '',
  )
  const windowDeclaration = 'let reloadGateWindow: BrowserWindow | null = null;'
  const legacyWindowDeclaration = appWindow === undefined ? `${windowDeclaration}\n` : ''
  entry = once(
    entry,
    'let host: RuntimeHost | null = null',
    `// ${RELOAD_MARKER}\n${legacyWindowDeclaration}const reloadGateToken=${JSON.stringify(token)};\nlet host: RuntimeHost | null = null`,
  )
  const registerIpc =
    'function registerIpc(\n  runtimeHost: RuntimeHost,\n  localZone: () => LocalZone | null,\n  drafts: DraftStorage,\n): void {'
  entry = once(
    entry,
    registerIpc,
    `${registerIpc}\n  // ${RELOAD_MARKER}\n  bindReloadGateHost(runtimeHost);\n  const authorizeReloadRequest=${authorizeReloadRequest.toString()};\n  pluginIpcMain.handle(${JSON.stringify(RELOAD_CHANNEL)}, (_event,payload:unknown)=>reloadGateCommand(authorizeReloadRequest(payload)));`,
  )
  const rememberWindow =
    "if(reloadGateWindow!==null)throw new Error('Reload gate requires one main window');"
  if (appWindow === undefined) {
    const anchor = '  if (presentation.hidden) keepOutOfSight(window)'
    entry = once(
      entry,
      anchor,
      `  // ${RELOAD_MARKER}\n  ${rememberWindow}\n  reloadGateWindow=window;\n${anchor}`,
    )
  } else {
    const factory = 'export function createAppWindows('
    const anchor = '    if (hidden()) keepOutOfSight(window)'
    appWindow = once(appWindow, factory, `// ${RELOAD_MARKER}\n${windowDeclaration}\n${factory}`)
    appWindow = once(
      appWindow,
      anchor,
      `    // ${RELOAD_MARKER}\n    ${rememberWindow}\n    reloadGateWindow=window;\n${anchor}`,
    )
  }
  entry = once(
    entry,
    '    if (db === null) return\n    await closeWorkspaceDatabaseAtQuit(db)\n    db = null',
    `    const reloadHeldDb=db;\n    if(reloadHeldDb===null)throw new Error('${RELOAD_MARKER}');\n    await closeWorkspaceDatabaseAtQuit(reloadHeldDb);\n    reloadGateFs.writeFileSync(${JSON.stringify(path.join(root, 'reload-native-db-closed.json'))},JSON.stringify({schema:1,closed:true,token:reloadGateToken}),{flag:'wx',mode:0o600});\n    db = null`,
  )
  demand(!entry.includes('fixtureSource:'))
  const preload =
    originals.get(preloadPath) +
    `\n// ${RELOAD_MARKER}\nif(process.isMainFrame)contextBridge.exposeInMainWorld('__pluginReloadGate',Object.freeze({\n command:(op:unknown,token:unknown)=>ipcRenderer.invoke(${JSON.stringify(RELOAD_CHANNEL)},{op,token})\n}));\n`
  let vite = once(
    originals.get(vitePath),
    "const workspacePackages = ['@brobot2/shared', '@brobot2/runtime']",
    `// ${RELOAD_MARKER}\nconst workspacePackages = ['@brobot2/shared', '@brobot2/runtime','@anthropic-ai/claude-agent-sdk']`,
  )
  vite = once(
    vite,
    '    main: {',
    `    main: {\n      resolve:{alias:{'@anthropic-ai/claude-agent-sdk':resolve(__dirname,'../../scripts/gates/plugin-reload/controlled-sdk.mjs')}},`,
  )
  fs.mkdirSync(destination, { mode: 0o700 })
  const created = []
  const removeModules = () => {
    for (const name of created) {
      const file = path.join(destination, name)
      demand(hash(readFile(file)) === hash(contents.get(name)))
      fs.unlinkSync(file)
    }
    // Refuse unknown additions; never recursively delete the source/evidence root.
    fs.rmdirSync(destination)
  }
  try {
    for (const [name, bytes] of contents) {
      fs.writeFileSync(path.join(destination, name), bytes, { flag: 'wx', mode: 0o600 })
      created.push(name)
    }
    fs.writeFileSync(mainPath, entry)
    if (projected.composition !== null) fs.writeFileSync(compositionPath, composition)
    if (appWindow !== undefined) fs.writeFileSync(appWindowPath, appWindow)
    fs.writeFileSync(preloadPath, preload)
    fs.writeFileSync(vitePath, vite)
  } catch (error) {
    for (const [file, bytes] of originals) fs.writeFileSync(file, bytes)
    removeModules()
    throw error
  }
  return {
    marker: RELOAD_MARKER,
    modulePins: modules.map(({ name, sha256, bytes }) => ({ name, sha256, bytes })),
    restore() {
      for (const [file, bytes] of originals) fs.writeFileSync(file, bytes)
      removeModules()
      for (const [file, bytes] of originals) demand(readFile(file).toString() === bytes)
    },
  }
}
