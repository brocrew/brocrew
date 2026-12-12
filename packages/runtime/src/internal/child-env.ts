import { lstatSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The environment for a provider child: all of `base`, as a plain client gets it, with each key of
 * `add` set on top. On Windows, where variable names have no case, a key of `add` replaces the
 * inherited key however it is spelled, so the child sees one value.
 */
export function buildChildEnv(
  add: Record<string, string> = {},
  base: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const fold = (key: string): string => (platform === 'win32' ? key.toUpperCase() : key)
  const replaced = new Set(Object.keys(add).map(fold))
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(base)) {
    if (value !== undefined && !replaced.has(fold(key))) env[key] = value
  }
  return Object.assign(env, add)
}

export function agentGitHubEnv(providerHome: string): Record<string, string> {
  // Only profiles enrolled by the operator have this directory. Ordinary launches inherit gh as before.
  const configDir = join(providerHome, 'brocrew-github-cli')
  if (!lstatSync(configDir, { throwIfNoEntry: false })?.isDirectory()) return {}
  // An invalid credential takes precedence over GitHub CLI's saved login, including the Keychain.
  // The BroCrew helpers supply their own credentials only in the subprocess that needs them.
  const blocked = 'brocrew-agent-use-brocrew-pr'
  return {
    GH_CONFIG_DIR: configDir,
    GH_TOKEN: blocked,
    GITHUB_TOKEN: '',
    GH_ENTERPRISE_TOKEN: blocked,
    GITHUB_ENTERPRISE_TOKEN: '',
  }
}
