import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { safeFailure, safeAppStderr } from './diagnostics.mjs'
import { safeMatrix, safeSelection, safeMatrixDrains, safeMatrixPageStates } from './matrix.mjs'
import { safePageState } from './page-state.mjs'
import { safeProviderState } from './provider-state.mjs'
import { safePluginState } from './plugin-state.mjs'

const GATE_BUILD_MARKER = 'packaged-plugin-gate-only'

export const checks = [
  'packagedArm64',
  'bundledNode',
  'bundledSupervisor',
  'pluginsTab',
  'installed',
  'profileCreated',
  'profileEnabled',
  'restartRetained',
  'concurrentWorkspaces',
  'reinstallRetained',
  'tamperedArchiveRefused',
  'foreignUrlRefused',
  'fakeBrowserOnly',
  'drawsWindow',
  'agentBrowserAction',
  'liveTabs',
]
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const report = () => ({
  passed: false,
  checks: Object.fromEntries(checks.map((k) => [k, false])),
  counts: {},
  cleanup: { drained: false, boundary: 'hosted-vm-teardown' },
  coverage: { agentBrowserActions: false, liveTabs: false, providerCredentialAudit: false },
})
export function finish(summary) {
  summary.passed =
    checks.every((key) => summary.checks[key] === true) &&
    summary.coverage?.agentBrowserActions === true &&
    summary.coverage?.liveTabs === true &&
    summary.coverage?.providerCredentialAudit === false &&
    !(summary.counts.failed > 0) &&
    summary.failure === undefined &&
    safeCleanup(summary.cleanup)
  return summary
}
export function requireCheck(summary, key, value) {
  if (!checks.includes(key) || value !== true) throw new Error('Gate assertion failed')
  summary.checks[key] = true
}
export function safeCleanup(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    Object.keys(value).sort().join(',') === 'boundary,drained' &&
    typeof value.drained === 'boolean' &&
    value.boundary === 'hosted-vm-teardown'
  )
}
export function safeReport(value) {
  if (typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0
  return (
    value !== null &&
    !Array.isArray(value) &&
    typeof value === 'object' &&
    Object.entries(value).every(([key, one]) =>
      key === 'providerState'
        ? safeProviderState(one)
        : key === 'pageState'
          ? safePageState(one)
          : key === 'pluginState'
            ? safePluginState(one)
            : key === 'matrixPageStates'
              ? safeMatrixPageStates(one)
              : key === 'probeMatrix'
                ? safeMatrix(one)
                : key === 'matrixDrains'
                  ? safeMatrixDrains(one)
                  : key === 'launchSelection'
                    ? safeSelection(one)
                    : ['failure', 'drainFailure'].includes(key)
                      ? safeFailure(one)
                      : key === 'appStderr'
                        ? safeAppStderr(one)
                        : key === 'cleanup'
                          ? safeCleanup(one)
                          : safeReport(one),
    )
  )
}
/** The sources a projected build rewrites, with their paths, as they are before it. */
export function buildSources(repository) {
  const configPath = path.join(
    repository,
    'apps/desktop/src/main/plugins/catalogue/build-config.ts',
  )
  const entryPath = path.join(repository, 'apps/desktop/src/main/index.ts')
  const compositionPath = path.join(repository, 'apps/desktop/src/main/runtime-host-composition.ts')
  const read = (file) => fs.readFileSync(file, 'utf8')
  const original = {
    config: read(configPath),
    entry: read(entryPath),
    composition: read(compositionPath),
  }
  return { configPath, entryPath, compositionPath, original }
}
/** Only temporary build inputs change. The committed product remains fail-closed. */
export function projectBuild(config, entry, composition, appData, browser) {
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
    `/* ${GATE_BUILD_MARKER} */ import { PackagedGateRuntime, preparePackagedGateHome } from ${JSON.stringify(path.join(path.dirname(appData), 'repo/scripts/gates/plugin-packaged/provider-fixture.mjs'))}\nimport { RuntimeHost, type RuntimeHostDeps } from './runtime/runtime-host'`,
  )
  composition = replace(
    composition,
    'const home = providerModules[provider].home\n      return connectionId === undefined\n        ? home.prepare(profileId)\n        : home.prepare(profileId, connectionId)',
    `/* ${GATE_BUILD_MARKER} */ return preparePackagedGateHome(${JSON.stringify(path.dirname(appData))}, userData, provider, profileId)`,
  )
  composition = replace(
    composition,
    '    loginRenewal: providerAuth.loginRenewal,\n',
    `    /* ${GATE_BUILD_MARKER} */ loginRenewal: undefined,\n`,
  )
  composition = replace(
    composition,
    'providerModules[provider].createRuntime()',
    `/* ${GATE_BUILD_MARKER} */ new PackagedGateRuntime(provider, ${JSON.stringify(path.dirname(appData))})`,
  )
  composition = replace(
    composition,
    'return providerModules[provider].prepareLaunch(profileId, connection)',
    `/* ${GATE_BUILD_MARKER} */ return Promise.resolve({ home: preparePackagedGateHome(${JSON.stringify(path.dirname(appData))}, userData, provider, profileId), runtime: new PackagedGateRuntime(provider, ${JSON.stringify(path.dirname(appData))}) })`,
  )
  if (together) [entry, composition] = [composition, null]
  entry = replace(
    entry,
    'const updateReopenAtLaunch =',
    // The app passes its environment on to every plugin; Chrome reads its browser from it.
    `/* ${GATE_BUILD_MARKER} */ app.setPath('appData', ${JSON.stringify(appData)})\n/* ${GATE_BUILD_MARKER} */ process.env.BROCREW_CHROME_EXECUTABLE = ${JSON.stringify(browser)}\nconst updateReopenAtLaunch =`,
  )
  entry = replace(
    entry,
    '            supervisor: pluginSupervisor,',
    `            /* ${GATE_BUILD_MARKER} */ fixtureSource: ${JSON.stringify(path.join(appData, 'repo-fixture'))},
            supervisor: pluginSupervisor,`,
  )
  return { config, entry, composition }
}
export const loopbackSandbox = `(version 1)
(allow default)
(deny network-outbound)
(allow network-outbound (remote ip "localhost:*"))
(deny file-read* file-write* (regex #"/Library/Keychains(/|$)"))
`
