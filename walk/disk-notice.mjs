import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
  statfsSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { RendererCdp } from '../scripts/lib/renderer-cdp.mjs'

assert.equal(process.env.GITHUB_ACTIONS, 'true')
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
const windows = process.platform === 'win32'
assert.ok(windows || process.platform === 'darwin')
assert.ok(process.env.WALK_VOLUME && process.env.RUNNER_TEMP)
const volume = realpathSync.native(process.env.WALK_VOLUME)
assert.equal(
  volume,
  windows ? 'R:\\' : realpathSync.native(join(process.env.RUNNER_TEMP, 'notice-volume')),
)
const gib = 1024 ** 3
const volumeStats = statfsSync(volume)
assert.ok(volumeStats.blocks * volumeStats.bsize > 7 * gib)
assert.ok(volumeStats.blocks * volumeStats.bsize < 9 * gib)
assert.ok(
  statfsSync(process.env.RUNNER_TEMP).bavail * statfsSync(process.env.RUNNER_TEMP).bsize > 9 * gib,
)

const evidence = resolve(process.argv[2])
mkdirSync(evidence, { recursive: true })
const userData = realpathSync.native(mkdtempSync(join(volume, 'app-')))
const home = mkdtempSync(join(process.env.RUNNER_TEMP, 'notice-home-'))
const appData = windows
  ? join(home, 'AppData', 'Roaming')
  : join(home, 'Library', 'Application Support')
const localAppData = join(home, 'AppData', 'Local')
const settingsRoot = join(appData, '@brobot2')
const themeFolder = join(settingsRoot, 'themes', 'notice-light')
const settings = join(settingsRoot, 'settings.json')
const fill = join(volume, 'disk-notice-walk-fill.bin')
const desktop = resolve('apps/desktop')
const electron = createRequire(join(desktop, 'package.json'))('electron')
mkdirSync(themeFolder, { recursive: true })
mkdirSync(localAppData, { recursive: true })
writeFileSync(
  join(themeFolder, 'theme.json'),
  JSON.stringify({
    format: 1,
    id: 'notice-light',
    name: 'Notice light',
    frame: { ink: '#20242c', paper: '#f6f7fa', accent: '#27399b' },
    content: { ink: '#20242c', paper: '#ffffff', accent: '#27399b', scheme: 'light' },
  }),
)

const env = {
  PATH: process.env.PATH,
  HOME: home,
  CFFIXED_USER_HOME: home,
  USERPROFILE: home,
  APPDATA: appData,
  LOCALAPPDATA: localAppData,
  TEMP: process.env.RUNNER_TEMP,
  TMP: process.env.RUNNER_TEMP,
  TMPDIR: process.env.RUNNER_TEMP,
  BROCREW_SKIP_UPDATE_CHECK: '1',
}
if (windows) {
  for (const key of [
    'SystemRoot',
    'WINDIR',
    'SystemDrive',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ComSpec',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
}
let child
let cdp
let log
let ownsFill = false
const receipts = []
const note = (step, facts = {}) => {
  const row = { at: new Date().toISOString(), step, ...facts }
  receipts.push(row)
  console.log(JSON.stringify(row))
  writeFileSync(join(evidence, 'results.json'), JSON.stringify(receipts, null, 2) + '\n')
}

function free() {
  const fs = statfsSync(userData)
  return fs.bavail * fs.bsize
}

async function until(what, check, budget = 25_000) {
  const deadline = Date.now() + budget
  while (Date.now() < deadline) {
    if (await check()) return
    if (child?.exitCode != null)
      throw new Error(`app exited while waiting for ${what}: ${child.exitCode}`)
    await delay(300)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

async function port() {
  const listing = createServer()
  await new Promise((done, fail) => listing.once('error', fail).listen(0, '127.0.0.1', done))
  const chosen = listing.address().port
  await new Promise((done) => listing.close(done))
  return chosen
}

async function open(width, name) {
  writeFileSync(
    settings,
    JSON.stringify({
      updates: { checkAutomatically: false },
      windows: { [userData]: { x: 0, y: 35, width, height: 780 } },
    }),
  )
  const debug = await port()
  log = openSync(join(evidence, `app-${name}.log`), 'w')
  child = spawn(
    electron,
    [`--remote-debugging-port=${debug}`, `--user-data-dir=${userData}`, '--use-mock-keychain', '.'],
    { cwd: desktop, env, stdio: ['ignore', log, log] },
  )
  const spawnError = new Promise((_, reject) => child.once('error', reject))
  cdp = await Promise.race([
    RendererCdp.attach(debug, { launchMs: 90_000, pollMs: 400 }),
    spawnError,
  ])
  await until(
    'the app shell',
    () => page('return Boolean(document.querySelector("[data-cy=side-rail]"))'),
    70_000,
  )
  assert.ok(
    existsSync(join(userData, 'brobot2.sqlite')),
    'the built app must use the mounted workspace',
  )
  const size = await page('return {inner: innerWidth, outer: outerWidth, height: innerHeight}')
  if (width <= 800) assert.ok(size.inner <= 800 && size.outer <= 820, JSON.stringify(size))
  note(`opened-${name}`, { size, freeBytes: free() })
}

async function close() {
  cdp?.close()
  cdp = undefined
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const ended = new Promise((done) => child.once('exit', done))
    let stopError
    try {
      if (windows)
        execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
      else child.kill('SIGTERM')
    } catch (error) {
      // The process may already have exited between checking it and asking Windows to stop it.
      stopError = error
    }
    await Promise.race([ended, delay(10_000)])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await Promise.race([ended, delay(10_000)])
    }
    if (child.exitCode === null && child.signalCode === null)
      throw stopError ?? new Error('The test app did not exit.')
  }
  child = undefined
  if (log !== undefined) closeSync(log)
  log = undefined
}
const page = (body) => cdp.evaluate(body)
const cy = (name) => `[data-cy="${name}"]`
const has = (name) => page(`return Boolean(document.querySelector(${JSON.stringify(cy(name))}))`)
async function click(name) {
  await until(name, () => has(name))
  await page(`document.querySelector(${JSON.stringify(cy(name))}).click()`)
}
const capture = (name) => cdp.shot(join(evidence, `${name}.png`))

async function useTheme(id) {
  await page(
    `return (async () => { await window.api.themes.set(${JSON.stringify(id)}); return true })()`,
  )
  await until(id, () =>
    page(`return document.documentElement.dataset.theme === ${JSON.stringify(id)}`),
  )
}

async function notice() {
  const state = await page(`
    const [line] = document.querySelectorAll('[data-cy=disk-strip]')
    const button = line?.querySelector('[data-cy=disk-open]')
    const title = document.querySelector('[data-cy=app-titlebar]')
    const pause = document.querySelector('[data-cy=paused-strip]')
    const shell = document.querySelector('.app > .shell')
    const words = line?.querySelector('span')
    if (!line || !button || !title || !shell || !words) return null
    const b = button.getBoundingClientRect()
    const range = document.createRange()
    range.selectNodeContents(words)
    const textRects = [...range.getClientRects()]
    return {
      count: document.querySelectorAll('[data-cy=disk-strip]').length,
      text: words.textContent.trim(),
      action: button.textContent.trim(),
      fits: [b, ...textRects].every(rect => rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1),
      joinsHeader: Math.abs(line.getBoundingClientRect().top - (pause ?? title).getBoundingClientRect().bottom) <= 1,
      aboveWorkspace: Math.abs(shell.getBoundingClientRect().top - line.getBoundingClientRect().bottom) <= 1,
      colour: getComputedStyle(line).backgroundColor,
      theme: document.documentElement.dataset.theme,
    }
  `)
  assert.ok(state)
  assert.equal(state.count, 1)
  assert.equal(
    state.text,
    'Less than 5 GiB free on this disk. If it fills up, agents’ work can’t be saved.',
  )
  assert.equal(state.action, 'Open Storage')
  assert.equal(state.fits, true)
  assert.equal(state.joinsHeader, true)
  assert.equal(state.aboveWorkspace, true)
  return state
}

async function showPage(action, name, ready) {
  await click(action)
  if (ready) await until(ready, () => has(ready))
  else
    await until(
      `selection of ${action}`,
      () =>
        page(`
    const el = document.querySelector(${JSON.stringify(cy(action))})
    return el?.getAttribute('aria-current') === 'page' || el?.classList.contains('active') ||
      el?.getAttribute('aria-selected') === 'true'
  `),
      8_000,
    )
  note(name, await notice())
  await capture(name)
}

try {
  assert.ok(free() >= 6 * gib, 'The empty image must start above the threshold')
  await open(1120, 'wide')
  assert.equal(await page('return window.api.storage.nearlyFull()'), false)
  await delay(1200)
  assert.equal(await has('disk-strip'), false)
  await capture('01-clear')
  note('healthy', { freeBytes: free() })

  const bytes = Math.floor((free() - 4 * gib) / 1024 ** 2) * 1024 ** 2
  assert.ok(bytes > 0 && bytes <= 4 * gib)
  const fd = openSync(fill, 'wx')
  ownsFill = true
  try {
    const block = randomBytes(1024 ** 2)
    for (let wrote = 0; wrote < bytes; wrote += block.length) {
      assert.equal(writeSync(fd, block), block.length)
    }
  } finally {
    closeSync(fd)
  }
  assert.ok(free() > 3 * gib && free() < 5 * gib, 'only the fixture disk may be low')
  note('filled', { freeBytes: free(), fillBytes: bytes })
  await until('automatic low-disk notice', () => has('disk-strip'), 80_000)
  await useTheme('crew-night')
  note('low-dark', await notice())
  await capture('02-low-dark')

  await showPage('rail-waiting', 'waiting')
  await showPage('rail-scheduled', 'scheduled')
  await showPage('rail-away', 'recent-activity')
  await showPage('rail-sessions', 'all-conversations')
  await showPage('rail-team', 'team')
  await showPage('new-conversation', 'new-conversation', 'new-conversation-surface')
  await showPage('disk-open', '03-open-storage', 'storage-page')
  const settingsTabs = await page(`
    return [...document.querySelectorAll('[data-cy^=settings-tab-]')]
      .filter(el => !el.disabled)
      .map(el => el.getAttribute('data-cy'))
  `)
  for (const tab of settingsTabs) {
    await click(tab)
    await until(tab, () =>
      page(`
      const el = document.querySelector(${JSON.stringify(cy(tab))})
      return el?.getAttribute('aria-selected') === 'true' || el?.classList.contains('active')
    `),
    )
    note(tab, await notice())
    await capture(tab)
  }

  await useTheme('notice-light')
  await click('pause')
  await until('Pause confirmation', () =>
    page('return document.querySelector("[data-cy=pause]")?.textContent?.includes("confirm")'),
  )
  await click('pause')
  await until('Pause strip', () => has('paused-strip'))
  note('low-light-with-pause', await notice())
  await capture('04-low-light-with-pause')
  await close()

  await open(800, 'narrow')
  await until(
    'both strips in the narrow window',
    async () => (await has('paused-strip')) && (await has('disk-strip')),
  )
  assert.equal((await notice()).theme, 'notice-light')
  await capture('05-narrow-light-pause')
  await useTheme('crew-night')
  note('narrow-dark-with-pause', await notice())
  await capture('06-narrow-dark-pause')

  rmSync(fill)
  ownsFill = false
  assert.ok(free() >= 6 * gib)
  const released = Date.now()
  await until('automatic clearing', async () => !(await has('disk-strip')), 80_000)
  assert.equal(await has('paused-strip'), true)
  await capture('07-cleared-pause-remains')
  note('cleared', { freeBytes: free(), lagMs: Date.now() - released, stillPaused: true })
  await click('resume')
  await until('Pause removed', async () => !(await has('paused-strip')))
  await capture('08-resumed')
} catch (error) {
  if (cdp) await capture('failure').catch(() => {})
  note('failure', { message: error instanceof Error ? error.message : String(error) })
  throw error
} finally {
  await close()
  if (ownsFill) rmSync(fill)
}
