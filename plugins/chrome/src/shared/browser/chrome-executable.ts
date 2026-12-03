import fs from 'node:fs'
import path from 'node:path'
import { browserEnvironment } from './browser-environment.js'
import { browserChoice } from './launchConfig.js'
import type { BrowserChoice } from './launchConfig.js'

/**
 * The browser to open. An app that hands over the person's own Local AppData leaves finding Chrome
 * on Windows to the plugin: the search starts here and is not waited for, so no disk holds up the
 * plugin's start, and opening Chrome waits for what it finds. Otherwise the answer is known now.
 */
export function chromeChoice(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): BrowserChoice {
  const searches =
    platform === 'win32' &&
    !env.BROCREW_CHROME_EXECUTABLE &&
    env.BROCREW_PLUGIN_USER_LOCALAPPDATA !== undefined
  if (!searches) return browserChoice('chrome', chromeExecutable(env, platform))
  let search: Promise<string | undefined> | undefined
  const find = () =>
    (search ??= findHandedOverChrome(env, platform).catch((error: unknown) => {
      search = undefined
      throw error
    }))
  // A failure is reported by the opening that waits for it.
  void find().catch(() => {})
  return { ...browserChoice('chrome'), find }
}

export function chromeExecutable(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (env.BROCREW_CHROME_EXECUTABLE || (platform !== 'win32' && platform !== 'darwin')) {
    return env.BROCREW_CHROME_EXECUTABLE
  }
  if (platform === 'darwin') {
    const bundle = (root: string) =>
      path.posix.join(root, 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome')
    const system = firstFile([bundle('/Applications')])
    if (system) return system
    try {
      const home = browserEnvironment(env, platform).HOME!
      return firstFile([bundle(path.posix.join(home, 'Applications'))])
    } catch {
      // The account's home cannot be read: keep asking for the Chrome channel.
      return undefined
    }
  }
  return firstFile(usualWindowsInstalls(env, platform))
}

const chromeUnder = (root: string) =>
  path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')

/** The usual places for Chrome on Windows: installed for every user, then for the account's own. */
function usualWindowsInstalls(env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string[] {
  const account = browserEnvironment(env, platform)
  const drive = env.SystemDrive ?? path.win32.parse(account.HOME!).root
  const roots = [
    env.ProgramW6432 ?? env.ProgramFiles ?? path.win32.join(drive, 'Program Files'),
    env['ProgramFiles(x86)'] ?? path.win32.join(drive, 'Program Files (x86)'),
    account.LOCALAPPDATA!,
  ]
  return roots.map(chromeUnder)
}

/**
 * First an install at its own plain path, a file on a drive that is no link and is not reached
 * through one: in Program Files, then in the handed-over folder. Then any file in the usual places.
 * The disk is read without blocking the plugin, however slow it is, and under no time limit.
 */
async function findHandedOverChrome(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): Promise<string | undefined> {
  for (const root of [
    env.ProgramW6432 ?? env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.BROCREW_PLUGIN_USER_LOCALAPPDATA,
  ]) {
    const candidate = root ? chromeUnder(root) : ''
    if (!/^[A-Za-z]:\\/.test(candidate)) continue
    try {
      const stat = await fs.promises.lstat(candidate)
      if (!stat.isFile() || stat.isSymbolicLink()) continue
      const real = await fs.promises.realpath(candidate)
      if (real.toLowerCase() === candidate.toLowerCase()) return real
    } catch {
      // Try the next installation location.
    }
  }
  for (const candidate of usualWindowsInstalls(env, platform)) {
    try {
      if ((await fs.promises.stat(candidate)).isFile()) return candidate
    } catch {
      // Try the next installation location.
    }
  }
  return undefined
}

function firstFile(candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      // Try the next installation location.
    }
  }
  return undefined
}
