import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * What an earlier build left in a plugin's data folder: a profile, a link and a sign-in, beside the
 * temporary and AppData folders that build pointed the plugin at.
 */
export const LEFT_BY_AN_EARLIER_BUILD: Readonly<Record<string, string>> = {
  'profiles/person/Default/Cookies': 'a fictional signed-in profile',
  'bridge/store.db': 'a fictional linked phone',
  'tokens.json': 'a fictional sign-in',
  'tmp/left-over': 'a fictional temporary file',
  'AppData/Local/left-over': 'a fictional settings file',
}

export function leaveAsAnEarlierBuildDid(data: string): void {
  for (const [name, text] of Object.entries(LEFT_BY_AN_EARLIER_BUILD)) {
    mkdirSync(dirname(join(data, name)), { recursive: true, mode: 0o700 })
    writeFileSync(join(data, name), text, { mode: 0o600 })
  }
}

export function whatIsLeft(data: string): Record<string, string> {
  return Object.fromEntries(
    Object.keys(LEFT_BY_AN_EARLIER_BUILD).map((name) => [
      name,
      readFileSync(join(data, name), 'utf8'),
    ]),
  )
}

/** A line for a fixture plugin's server: the folders it was started with, and what it finds in its data folder. */
export const FOLDERS_ROUTE = ` if (req.url === '/v1/folders') { const e = process.env, data = e.BROCREW_CHROME_DATA; return res.end(JSON.stringify({data, home: e.HOME, config: e.XDG_CONFIG_HOME, temporary: [e.TMPDIR, e.TMP, e.TEMP], profile: e.USERPROFILE, roaming: e.APPDATA, local: e.LOCALAPPDATA, user: e.BROCREW_PLUGIN_USER_LOCALAPPDATA, left: Object.fromEntries(${JSON.stringify(Object.keys(LEFT_BY_AN_EARLIER_BUILD))}.map(name => [name, fs.readFileSync(data + '/' + name, 'utf8')]))})); }\n`

/** What that route answers when a plugin has the app's own folders and its data folder as it was left. */
export function theAppsOwnFolders(data: string, env: NodeJS.ProcessEnv = process.env) {
  return {
    data,
    home: env.HOME,
    config: env.XDG_CONFIG_HOME,
    temporary: [env.TMPDIR ?? null, env.TMP ?? null, env.TEMP ?? null],
    profile: env.USERPROFILE,
    roaming: env.APPDATA,
    local: env.LOCALAPPDATA,
    // Older Chrome plugin releases start their search for the person's Chrome on Windows from this.
    user: process.platform === 'win32' ? (env.LOCALAPPDATA ?? '') : undefined,
    left: LEFT_BY_AN_EARLIER_BUILD,
  }
}
