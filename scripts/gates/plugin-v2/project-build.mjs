import path from 'node:path'

const GATE_BUILD_MARKER = 'packaged-plugin-gate-only'

/** Only temporary build inputs change; the caller restores the sources afterwards. */
export function projectBuild(entry, composition, appData, browser, repo) {
  if (![appData, browser].every(path.isAbsolute)) throw new Error('Invalid gate build inputs')
  if (entry.match(/\bpinTheDataFolder\(app(?=[,)])/g)?.length !== 1)
    throw new Error('Build anchor changed')
  const replace = (source, before, after) => {
    if (source.split(before).length !== 2) throw new Error('Build anchor changed')
    return source.replace(before, after)
  }
  // A source from before card 74 keeps createRuntimeHost, and so these anchors, in index.ts.
  const together = composition === null
  if (together) composition = entry
  composition = replace(
    composition,
    "import { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'",
    `/* ${GATE_BUILD_MARKER} */ import { PackagedGateRuntime, preparePackagedGateHome } from ${JSON.stringify(path.join(repo, 'scripts/gates/plugin-v2/provider-fixture.mjs').replaceAll('\\', '/'))}\nimport { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'`,
  )
  composition = replace(
    composition,
    'door: withAgentLaunch(\n      doorOverModules(\n        providerAccess,',
    `/* ${GATE_BUILD_MARKER} */ door: withAgentLaunch(\n      doorOverModules(\n        Object.fromEntries(Object.entries(providerAccess).map(([provider, one]) => [provider, { ...one, auth: { ...one.auth, renewal: undefined }, prepareLaunch: (profileId) => Promise.resolve({ home: preparePackagedGateHome(${JSON.stringify(path.dirname(appData))}, userData, provider, profileId), runtime: new PackagedGateRuntime(provider, ${JSON.stringify(path.dirname(appData))}) }) }])),`,
  )
  if (together) [entry, composition] = [composition, null]
  entry = replace(
    entry,
    'const { settingsFile, updateReopenAtLaunch } = updateAtLaunch(app)',
    // The app passes its environment on to every plugin; Chrome reads its browser from it.
    `/* ${GATE_BUILD_MARKER} */ app.setPath('appData', ${JSON.stringify(appData)})\n/* ${GATE_BUILD_MARKER} */ process.env.BROCREW_CHROME_EXECUTABLE = ${JSON.stringify(browser)}\nconst { settingsFile, updateReopenAtLaunch } = updateAtLaunch(app)`,
  )
  return { entry, composition }
}
