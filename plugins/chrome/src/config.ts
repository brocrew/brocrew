import { privateFolder } from './privatePaths.js'
import path from 'node:path'
import { chromeChoice } from './shared/browser/chrome-executable.js'
import type { BrowserChoice } from './shared/browser/launchConfig.js'
import { sharedProfilesRelease, sharedProfilesReleased } from './sharedProfilesRelease.js'
import { ConfigError, configLocation, privateDirectory, readTokenPair } from '../../shared/config.js'
export { ConfigError } from '../../shared/config.js'
export interface AgentChromeConfig {
  port: number
  shared?: { root: string; workspaceId: string; workspaceLabel: string; migrationApproved: boolean }
  home: string
  authPath: string
  workspace: string
  downloadsRoot: string
  browser?: BrowserChoice
  token: string
  adminToken: string
  noSandbox?: boolean
  noTestType?: boolean
}

export function loadConfig(env: Record<string, string | undefined>): AgentChromeConfig {
  const { home, authPath, port } = configLocation(
    env.BROCREW_CHROME_DATA,
    env.BROCREW_CHROME_AUTH,
    env.BROCREW_CHROME_PORT,
  )
  if (env.BROCREW_CHROME_EXECUTABLE && !path.isAbsolute(env.BROCREW_CHROME_EXECUTABLE))
    throw new ConfigError('Plugin unavailable. Try again.')
  privateDirectory(home)
  const pair = readTokenPair(authPath)
  const sharedRoot = env.BROCREW_CHROME_SHARED
  let shared: AgentChromeConfig['shared']
  if (sharedRoot !== undefined && sharedProfilesReleased(process.platform, sharedProfilesRelease)) {
    const workspaceId = env.BROCREW_PLUGIN_OWNER_ID
    if (
      !path.isAbsolute(sharedRoot) ||
      !workspaceId ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(workspaceId)
    )
      throw new ConfigError('Shared Chrome workspace identity is invalid.')
    privateFolder(sharedRoot, sharedRoot)
    shared = {
      root: sharedRoot,
      workspaceId,
      workspaceLabel:
        (env.BROCREW_PLUGIN_OWNER_LABEL ?? '')
          .replace(/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029]/gu, ' ')
          .trim()
          .slice(0, 80) || 'another',
      migrationApproved: true,
    }
  }
  const workspace = path.join(home, 'files')
  const downloadsRoot = path.join(home, 'downloads')
  for (const dir of [workspace, downloadsRoot]) {
    privateFolder(home, dir, true)
    privateDirectory(dir)
  }
  return {
    port,
    home,
    authPath,
    workspace,
    downloadsRoot,
    ...(shared ? { shared } : {}),
    token: pair.token,
    adminToken: pair.adminToken,
    browser: chromeChoice(env),
  }
}
