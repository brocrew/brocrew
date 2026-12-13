import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'

/**
 * Each plugin's own reader of what it keeps, run first as an earlier build started a plugin (home,
 * AppData and temporary folders all inside its data folder) and then with the app's own folders.
 * The host's tests show the same data folder is handed over; these show what is in it is found.
 */

/** A plugin's own module. Plugins are packages of their own, compiled apart from the app. */
const plugin = <T>(path: string): Promise<T> =>
  import(pathToFileURL(resolve(__dirname, '../../../plugins', path)).href)

type Handed = Record<string, string | undefined>
interface ProfileStore {
  create(name: string, createdBy: 'panel'): unknown
  list(): unknown[]
  dirOf(name: string): string
}
interface AccountStore {
  save(account: object): void
  list(): unknown[]
  readonly damaged: boolean
}
interface WhatsAppConfig {
  home: string
  bridgeData: string
}
interface SettingsStore {
  setWritable(group: string, on: boolean): unknown
  get(): { writable: readonly string[] }
}
interface Bridge {
  close(): Promise<void>
}

/**
 * What the WhatsApp plugin started its bridge with. The bridge is a program of its own that reads the
 * link from the folder it is given; a stand-in records what the plugin hands it and ends when told.
 */
const bridges = vi.hoisted(() => [] as { cwd: unknown; env: unknown; told(): string }[])
vi.mock('node:child_process', async (original) => {
  const { EventEmitter } = await import('node:events')
  const { PassThrough } = await import('node:stream')
  return {
    ...(await original<typeof import('node:child_process')>()),
    spawn: (
      _program: string,
      _args: readonly string[],
      options: { cwd?: string; env?: object },
    ) => {
      const stdin = new PassThrough()
      let told = ''
      stdin.on('data', (chunk: Buffer) => (told += chunk.toString()))
      const child = Object.assign(new EventEmitter(), { stdin, stdout: new PassThrough() })
      stdin.on('end', () => child.emit('exit', 0))
      bridges.push({ cwd: options.cwd, env: options.env, told: () => told })
      return child
    },
  }
})

const roots: string[] = []
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** A plugin's data folder and its auth file, with the folders an earlier build pointed it at. */
function startedByAnEarlierBuild(id: 'CHROME' | 'GOOGLE' | 'WHATSAPP') {
  const root = mkdtempSync(join(tmpdir(), 'fictional-plugin-state-'))
  roots.push(root)
  const data = join(root, 'data')
  const temporary = join(data, 'tmp')
  mkdirSync(temporary, { recursive: true, mode: 0o700 })
  const auth = join(root, 'auth.json')
  writeFileSync(auth, JSON.stringify({ mcpToken: 'm'.repeat(32), adminToken: 'a'.repeat(32) }))
  const replaced = {
    HOME: data,
    USERPROFILE: data,
    APPDATA: join(data, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(data, 'AppData', 'Local'),
    XDG_CONFIG_HOME: data,
    TMPDIR: temporary,
    TMP: temporary,
    TEMP: temporary,
  }
  for (const [name, value] of Object.entries(replaced)) vi.stubEnv(name, value)
  /** What the host hands a plugin, over whatever environment the plugin was started in. */
  const handed = () => ({
    ...process.env,
    [`BROCREW_${id}_DATA`]: data,
    [`BROCREW_${id}_AUTH`]: auth,
  })
  return { data, handed, replaced }
}

/** From here on the plugin has the app's own folders, none of them inside its data folder. */
function startedWithTheAppsOwnFolders(replaced: Record<string, string>) {
  vi.unstubAllEnvs()
  for (const [name, value] of Object.entries(replaced)) expect(process.env[name]).not.toBe(value)
}

it('the Chrome plugin finds a profile an earlier build made', async () => {
  const { createProfileStore } = await plugin<{
    createProfileStore(options: { home: string }): ProfileStore
  }>('chrome/src/profiles/store.ts')
  const { data, replaced } = startedByAnEarlierBuild('CHROME')
  const made = createProfileStore({ home: data }).create('fern', 'panel')
  startedWithTheAppsOwnFolders(replaced)
  const store = createProfileStore({ home: data })
  expect(store.list()).toEqual([made])
  expect(store.dirOf('fern')).toBe(join(data, 'profiles', 'fern'))
  expect(existsSync(store.dirOf('fern'))).toBe(true)
})

it('the Google plugin finds a sign-in an earlier build kept', async () => {
  const { createAccountStore } = await plugin<{ createAccountStore(home: string): AccountStore }>(
    'google/src/accounts.ts',
  )
  const { loadConfig: googleConfig } = await plugin<{ loadConfig(env: Handed): { home: string } }>(
    'google/src/config.ts',
  )
  const { handed, replaced } = startedByAnEarlierBuild('GOOGLE')
  const account = {
    email: 'ana@example.invalid',
    refreshToken: 'a-fictional-refresh-token',
    caps: ['gmail-read', 'drive-read'],
    reconnect: false,
  }
  createAccountStore(googleConfig(handed()).home).save(account)
  startedWithTheAppsOwnFolders(replaced)
  const store = createAccountStore(googleConfig(handed()).home)
  expect(store.damaged).toBe(false)
  expect(store.list()).toEqual([account])
})

it('the WhatsApp plugin finds the link and the chosen groups an earlier build kept', async () => {
  const { loadConfig: whatsAppConfig } = await plugin<{ loadConfig(env: Handed): WhatsAppConfig }>(
    'whatsapp/src/config.ts',
  )
  const { createSettingsStore } = await plugin<{
    createSettingsStore(home: string): SettingsStore
  }>('whatsapp/src/settings.ts')
  const { handed, replaced } = startedByAnEarlierBuild('WHATSAPP')
  const earlier = whatsAppConfig(handed())
  // The bridge keeps the link in the folder this plugin gives it; only the bridge reads it.
  writeFileSync(join(earlier.bridgeData, 'session.db'), 'a fictional linked phone')
  createSettingsStore(earlier.home).setWritable('1234567890@g.us', true)
  startedWithTheAppsOwnFolders(replaced)
  const now = whatsAppConfig(handed())
  expect(now).toEqual(earlier)
  expect(readFileSync(join(now.bridgeData, 'session.db'), 'utf8')).toBe('a fictional linked phone')
  expect(createSettingsStore(now.home).get().writable).toEqual(['1234567890@g.us'])
})

it('the WhatsApp plugin starts its bridge on that link exactly as an earlier build did', async () => {
  const { loadConfig } = await plugin<{ loadConfig(env: Handed): WhatsAppConfig }>(
    'whatsapp/src/config.ts',
  )
  const { startBridge } = await plugin<{ startBridge(options: object): Bridge }>(
    'whatsapp/src/bridge.ts',
  )
  const { data, handed, replaced } = startedByAnEarlierBuild('WHATSAPP')
  const program = join(data, '..', 'fictional-bridge')
  writeFileSync(program, 'a fictional bridge program')
  /** The folder, environment and configuration the bridge is started with; its token is new each time. */
  const startedWith = async () => {
    const before = bridges.length
    const bridge = startBridge({
      config: loadConfig(handed()),
      program,
      sha256: createHash('sha256').update('a fictional bridge program').digest('hex'),
      logger: { info() {}, warn() {}, error() {} },
      onUnlinked() {},
    })
    await vi.waitFor(() => expect(bridges[before]?.told()).toContain('\n'))
    const { cwd, env, told } = bridges[before]!
    const { token, ...configuration } = JSON.parse(told()) as Record<string, unknown>
    expect(token).toMatch(/^[a-f0-9]{64}$/)
    await bridge.close()
    return { cwd, env, configuration }
  }
  const earlier = await startedWith()
  startedWithTheAppsOwnFolders(replaced)
  const now = await startedWith()
  expect(now).toEqual(earlier)
  expect(now).toMatchObject({
    cwd: join(data, 'bridge'),
    env: { HOME: data },
    configuration: { dataDir: join(data, 'bridge') },
  })
})
