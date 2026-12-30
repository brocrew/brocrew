import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { installShutdownSignals } from './shared/browser/shutdownSignals.js'
import type { BrowserChoice } from './shared/browser/launchConfig.js'
import { startAgentChrome } from './app.js'
import type { RunningAgentChrome } from './app.js'
import { ChromeBrowser } from './browser/chromeBrowser.js'
import type { ChromeBrowserOptions } from './browser/chromeBrowser.js'
import { requestMacProfileQuit } from './browser/macProfileQuit.js'
import { loadConfig } from './config.js'
import type { AgentChromeConfig } from './config.js'
import { createLogger } from './logger.js'
import type { Logger } from './logger.js'
import { createProfileStore, displayNameOf } from './profiles/store.js'
import { createSharedProfileStore } from './profiles/sharedStore.js'
import { sharedProfilesRelease, sharedProfilesReleased } from './sharedProfilesRelease.js'
import type { ProfileStore } from './profiles/store.js'
import { announceListening } from '../../shared/announce-listening.js'
export function createChromeBrowser(
  store: ProfileStore,
  logger: Logger,
  browser?: BrowserChoice,
  over: Partial<ChromeBrowserOptions> = {},
): ChromeBrowser {
  return new ChromeBrowser({
    dirOf: store.dirOf,
    ...(store.shared
      ? {
          acquireLease: store.shared.acquire,
          authorization: store.shared.identity,
          foreignCloseTarget: store.shared.foreignCloseTarget,
          ...(process.platform === 'darwin' ? { requestForeignQuit: requestMacProfileQuit } : {}),
        }
      : {}),
    profileExists: (name) => {
      const rec = store.get(name)
      return rec !== undefined && !rec.deleting
    },
    logger,
    ...(browser ? { browser } : {}),
    // A temporary profile has no extensions of its own, but needs the helper to block sites.
    extensionsFor: (name) => {
      const rec = store.get(name)
      return rec?.allowExtensions === true || rec?.temporary === true
    },
    blockedSites: store.blockedSites,
    syncFor: (name) => store.get(name)?.allowSync === true,
    nameOf: (name) => {
      const rec = store.get(name)
      return rec && displayNameOf(rec)
    },
    helperFor: (name) => store.get(name)?.helper ?? 'on',
    rememberHelper: (name, helper) => {
      if (store.get(name) && store.get(name)?.helper !== helper) store.setHelper(name, helper)
    },
    ...over,
  })
}
export function createConfiguredProfileStore(config: AgentChromeConfig): ProfileStore {
  return config.shared && sharedProfilesReleased(process.platform, sharedProfilesRelease)
    ? createSharedProfileStore({
        home: config.home,
        shared: config.shared.root,
        workspaceId: config.shared.workspaceId,
        workspaceLabel: config.shared.workspaceLabel,
        migrationApproved: true,
      })
    : createProfileStore({ home: config.home })
}
async function main(): Promise<void> {
  const logger = createLogger('agent-chrome')
  let running: RunningAgentChrome
  let browser: ChromeBrowser
  let config: AgentChromeConfig
  let store: ProfileStore
  try {
    config = loadConfig(process.env)
    store = createConfiguredProfileStore(config)
    browser = createChromeBrowser(store, logger, config.browser, {
      noSandbox: config.noSandbox,
      noTestType: config.noTestType,
      downloadsRoot: config.downloadsRoot,
      ...(config.shared ? { helperDir: () => path.join(config.shared!.root, 'helper') } : {}),
      // The package ships the helper beside server.mjs; the working folder never matters.
      helperSource: fileURLToPath(new URL('./helper/', import.meta.url)),
    })
    running = await startAgentChrome(config, { browser, store, logger })
  } catch (e) {
    process.stderr.write(
      `agent-chrome: cannot start: ${e instanceof Error ? e.message : 'unknown error'}\n`,
    )
    process.exit(1)
  }
  announceListening(running.httpServer)
  // A restart reopens nothing: the person and agents open Chrome profiles when they need them.
  installShutdownSignals({ closeAll: () => browser.closeAll() })
  process.on('unhandledRejection', (e) =>
    logger.error('unhandled rejection', { errorName: e instanceof Error ? e.name : typeof e }),
  )
  void running
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main()

export { startAgentChrome } from './app.js'
export { loadConfig } from './config.js'
export { createProfileStore } from './profiles/store.js'
