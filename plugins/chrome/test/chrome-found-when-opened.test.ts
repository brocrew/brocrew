import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { startAgentChrome } from '../src/app.js'
import { ChromeBrowser } from '../src/browser/chromeBrowser.js'
import { loadConfig } from '../src/config.js'
import { createChromeBrowser } from '../src/index.js'
import { silentLogger } from '../src/logger.js'
import { createProfileStore } from '../src/profiles/store.js'
import type { ChromiumLaunchOptions } from '../src/shared/browser/browser-launch.js'
import { chromeChoice } from '../src/shared/browser/chrome-executable.js'
import { removeTempHomes } from '../../shared/test/remove-temp-home.js'

const homes: string[] = []
const scratch = () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-found-')))
  homes.push(home)
  return home
}
afterEach(async () => {
  vi.restoreAllMocks()
  await removeTempHomes(homes.splice(0))
})

it('is ready to serve while a very slow disk has not answered the search for Chrome', async () => {
  const search = vi
    .spyOn(fs.promises, 'lstat')
    .mockReturnValue(new Promise<never>(() => {}) as ReturnType<typeof fs.promises.lstat>)
  const home = scratch()
  const auth = path.join(home, 'auth.json')
  const adminToken = 'fictional-admin-'.repeat(8)
  fs.writeFileSync(auth, JSON.stringify({ mcpToken: 'fictional-tool-'.repeat(8), adminToken }), {
    mode: 0o600,
  })
  const config = loadConfig({ BROCREW_CHROME_DATA: home, BROCREW_CHROME_AUTH: auth })
  const choice = chromeChoice(
    {
      SystemDrive: 'C:',
      ProgramFiles: 'C:\\Program Files',
      BROCREW_PLUGIN_USER_LOCALAPPDATA: 'C:\\Users\\Fern\\AppData\\Local',
    },
    'win32',
  )
  expect(search).toHaveBeenCalled()
  const store = createProfileStore({ home })
  const app = await startAgentChrome(
    { ...config, browser: choice },
    { browser: createChromeBrowser(store, silentLogger, choice), store, logger: silentLogger },
  )
  try {
    const { port } = app.httpServer.address() as { port: number }
    const health = await fetch(`http://127.0.0.1:${port}/healthz`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
    expect(health.status).toBe(200)
  } finally {
    await app.close()
  }
})

it('opens the install the search found, after waiting for it', async () => {
  const home = scratch()
  fs.mkdirSync(path.join(home, 'profiles'), { mode: 0o700 })
  const launched: ChromiumLaunchOptions[] = []
  let answer: (found: string) => void = () => {}
  const found = new Promise<string>((resolve) => (answer = resolve))
  const browser = new ChromeBrowser({
    dirOf: (name) => path.join(home, 'profiles', name),
    downloadsRoot: path.join(home, 'downloads'),
    lockHeld: async () => false,
    browser: { channel: 'chrome', find: () => found },
    launchContext: async (options) => {
      launched.push(options)
      throw new Error('fictional launch reached')
    },
  })
  const opening = expect(browser.ensure('fern')).rejects.toThrow()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(launched).toEqual([])
  answer('/fictional/found/chrome')
  await opening
  expect(launched[0]?.executablePath).toBe('/fictional/found/chrome')
  await browser.closeAll()
})

const waitingBrowser = (home: string, find: () => Promise<string | undefined>) => {
  fs.mkdirSync(path.join(home, 'profiles'), { mode: 0o700 })
  const launch = vi.fn(async () => {
    throw new Error('fictional launch reached')
  })
  return {
    launch,
    browser: new ChromeBrowser({
      dirOf: (name) => path.join(home, 'profiles', name),
      downloadsRoot: path.join(home, 'downloads'),
      lockHeld: async () => false,
      browser: { channel: 'chrome', find },
      launchContext: launch,
    }),
  }
}
const stages = (home: string) =>
  fs
    .readdirSync(path.join(home, 'downloads'), { recursive: true })
    .filter((name) => String(name).includes('stage-'))

it('lets a cancelled opening go at once, leaving the profile free while the search goes on', async () => {
  const home = scratch()
  const search = new Promise<string>(() => {})
  const { browser, launch } = waitingBrowser(home, () => search)
  const cancel = new AbortController()
  const opening = expect(browser.ensure('fern', cancel.signal)).rejects.toThrow('fictional cancel')
  await new Promise((resolve) => setTimeout(resolve, 50))
  cancel.abort(new Error('fictional cancel'))
  await opening
  await browser.close('fern')
  await browser.closeAll()
  expect(launch).not.toHaveBeenCalled()
  expect(fs.existsSync(path.join(home, 'downloads')) ? stages(home) : []).toEqual([])
})

it('leaves nothing staged when the search fails', async () => {
  const home = scratch()
  const { browser, launch } = waitingBrowser(home, () =>
    Promise.reject(new Error('fictional account unavailable')),
  )
  await expect(browser.ensure('fern')).rejects.toThrow()
  await browser.closeAll()
  expect(launch).not.toHaveBeenCalled()
  expect(fs.existsSync(path.join(home, 'downloads')) ? stages(home) : []).toEqual([])
})

it('makes and saves nothing when the permission to open goes while the search is still running', async () => {
  const home = scratch()
  fs.mkdirSync(path.join(home, 'profiles'), { mode: 0o700 })
  let answer: (found: string) => void = () => {}
  const search = new Promise<string>((resolve) => (answer = resolve))
  let allowed = 'fictional-first'
  const helperFor = vi.fn(() => 'on' as const)
  const rememberHelper = vi.fn()
  const launch = vi.fn(async () => {
    throw new Error('fictional launch reached')
  })
  const browser = new ChromeBrowser({
    dirOf: (name) => path.join(home, 'profiles', name),
    downloadsRoot: path.join(home, 'downloads'),
    lockHeld: async () => false,
    browser: { channel: 'chrome', find: () => search },
    authorization: () => allowed,
    helperSource: path.join(home, 'helper'),
    helperFor,
    rememberHelper,
    launchContext: launch,
  })
  const made = vi.spyOn(fs, 'mkdtempSync')
  const opening = expect(browser.ensure('fern')).rejects.toThrow('profile authorization changed')
  await new Promise((resolve) => setTimeout(resolve, 50))
  allowed = 'fictional-second'
  answer('/fictional/found/chrome')
  await opening
  expect(made.mock.calls.filter(([prefix]) => String(prefix).endsWith('stage-'))).toEqual([])
  expect(helperFor).not.toHaveBeenCalled()
  expect(rememberHelper).not.toHaveBeenCalled()
  expect(launch).not.toHaveBeenCalled()
  await browser.closeAll()
})
