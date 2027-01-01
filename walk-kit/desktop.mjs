import { chromium } from 'playwright-core'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  throw new Error('This driver requires a disposable hosted runner.')
}

export const windows = process.platform === 'win32'
export const out = resolve('out')
export const home = resolve(process.env.RUNNER_TEMP, 'fictional-walk-home')
export const appData = windows ? join(home, 'AppData', 'Roaming') : join(home, 'Library', 'Application Support')
export const data = join(appData, '@brobot2', 'desktop')
const local = join(home, 'AppData', 'Local')
const appBundle = '/Applications/BroCrew.app'
export const app = windows ? join(process.env.LOCALAPPDATA, 'Programs', 'BroCrew', 'BroCrew.exe') :
  join(appBundle, 'Contents', 'MacOS', 'BroCrew')
const kit = resolve(import.meta.dirname)
mkdirSync(out, { recursive: true })
export const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms))
export const note = (detail) => appendFileSync(join(out, 'walk.txt'), new Date().toISOString() + ' ' + detail + '\n')
export let page
export let browser
let child
export const desktopPid = () => child?.pid
let port = 9290

export function powershell(mode, target, output) {
  execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(kit, 'windows-ui.ps1'),
    '-Mode', mode, '-Target', String(target), '-Output', output,
  ], { encoding: 'utf8', timeout: 260000, stdio: ['ignore', 'pipe', 'pipe'] }).trim().split(/\r?\n/)
    .filter(Boolean).forEach(note)
}

export function nativeShot(name) {
  const destination = join(out, name + '.png')
  try {
    if (windows) powershell('screen', 'unused', destination)
    else execFileSync('screencapture', ['-x', destination], { timeout: 15000 })
    return existsSync(destination)
  } catch (error) {
    note('Native screenshot unavailable for ' + name + ': ' + error.message.split('\n')[0])
    return false
  }
}

export async function install(folder, interactive = false) {
  const extension = windows ? '.exe' : '.dmg'
  const files = readdirSync(folder).filter((file) => file.endsWith(extension))
  if (files.length !== 1) throw new Error('Expected exactly one ' + extension + ' installer in ' + folder)
  const installer = resolve(folder, files[0])
  note('Installing ' + files[0])
  if (windows) {
    if (interactive) powershell('install', installer, out)
    else {
      const result = spawn(installer, ['/S'], { stdio: 'ignore' })
      await new Promise((resolveInstall, reject) => {
        result.once('error', reject)
        result.once('exit', (code) => code === 0 ? resolveInstall() : reject(new Error('Installer exit ' + code)))
      })
    }
  } else {
    const mount = join(process.env.RUNNER_TEMP, 'BroCrew Walk Disk')
    execFileSync('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, installer], { stdio: 'ignore' })
    try {
      if (interactive) {
        execFileSync('open', [mount])
        await sleep(2500)
        nativeShot('installer-mounted')
      }
      // Use the copy operation represented by the disk image's drag-to-Applications step.
      if (existsSync(appBundle)) execFileSync('rm', ['-rf', appBundle])
      execFileSync('ditto', [join(mount, 'BroCrew.app'), appBundle])
    } finally {
      execFileSync('hdiutil', ['detach', mount], { stdio: 'ignore' })
    }
  }
  if (!existsSync(app)) throw new Error('Installed app executable was not found.')
}

export async function start({ timezone } = {}) {
  mkdirSync(home, { recursive: true })
  mkdirSync(appData, { recursive: true })
  mkdirSync(local, { recursive: true })
  port += 1
  const ca = resolve('certs/ca.pem')
  const appEnv = {
    ...process.env,
    ...windows ? { HOME: home, USERPROFILE: home, APPDATA: appData, LOCALAPPDATA: local } :
      { HOME: home, CFFIXED_USER_HOME: home },
    BROCREW_SKIP_UPDATE_CHECK: '1',
    NODE_USE_ENV_PROXY: '1',
    NODE_EXTRA_CA_CERTS: ca,
    SSL_CERT_FILE: ca,
    HTTPS_PROXY: 'http://127.0.0.1:8765',
    HTTP_PROXY: 'http://127.0.0.1:8765',
    NO_PROXY: '127.0.0.1,localhost',
    ...(timezone ? { TZ: timezone } : {}),
  }
  const log = openSync(join(out, 'app.log'), 'a')
  try {
    child = spawn(app, [
      '--remote-debugging-port=' + port,
      '--user-data-dir=' + data,
      ...windows ? [] : ['--use-mock-keychain'],
    ], { stdio: ['ignore', log, log], env: appEnv })
    child.on('error', (error) => note('Start failed: ' + error.message))
  } finally {
    closeSync(log)
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 2500 })
      break
    } catch {
      if (child.exitCode !== null) throw new Error('App exited at startup with ' + child.exitCode)
      await sleep(1000)
    }
  }
  if (!browser) throw new Error('App CDP port did not become ready.')
  for (let attempt = 0; attempt < 30; attempt++) {
    page = browser.contexts()[0].pages().find((window) => window.url().startsWith('file:'))
    if (page) break
    await sleep(1000)
  }
  if (!page) throw new Error('No BroCrew window opened.')
  page.setDefaultTimeout(20000)
  await cy('new-conversation').waitFor({ timeout: 60000 })
  note('App opened. PID=' + child.pid + ' isolated workspace exists: ' + existsSync(data))
}

export async function quit() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return
  if (windows) powershell('close', child.pid, out)
  else execFileSync('osascript', ['-e', 'tell application id "com.brobot2.desktop" to quit'], { timeout: 25000 })
  for (let attempt = 0; attempt < 30 && child.exitCode === null && child.signalCode === null; attempt++) {
    await sleep(1000)
  }
  if (child.exitCode === null && child.signalCode === null) throw new Error('App stayed open after Quit.')
  await browser?.close().catch(() => {})
  browser = page = undefined
  note('App exited after a normal close.')
}

export async function cleanup() {
  try {
    await quit()
  } catch (error) {
    note('Normal close during cleanup: ' + error.message.split('\n')[0])
    if (child && child.exitCode === null && child.signalCode === null) child.kill()
    await browser?.close().catch(() => {})
  }
}

export const cy = (name) => page.locator('[data-cy="' + name + '"]:visible').first()
export const words = (value) => page.getByText(value, { exact: true }).first()
export async function shot(name) {
  await page.screenshot({ path: join(out, name + '.png'), timeout: 10000 })
  const visibleText = await page.locator('body').innerText()
  const controls = await page.locator('[data-cy]:visible').evaluateAll((nodes) =>
    [...new Set(nodes.map((node) => node.getAttribute('data-cy')))].slice(0, 120))
  note(name + ': ' + visibleText.replace(/\s+/g, ' ').slice(0, 1300))
  note('Visible controls: ' + controls.join(' '))
}
export async function fakeClaude() {
  await cy('rail-settings').click()
  await page.getByRole('tab', { name: 'Providers', exact: true }).click()
  await cy('provider-tile-claude').click()
  await shot('03-claude-setup')
  const setup = page.locator('[data-cy="provider-install"]:visible button').first()
  if (await setup.isVisible()) {
    await setup.click()
    await shot('04-claude-installing')
  }
  const add = page.locator('[data-cy="connection-add"]:visible:not([disabled]), [data-cy="connection-add-api-key"]:visible:not([disabled])').first()
  await add.waitFor({ timeout: 300000 })
  if (await cy('connection-add').isVisible()) await cy('connection-add').click()
  await cy('connection-add-api-key').click()
  await shot('05-add-fictional-key')
  await page.locator('input[type="password"]:visible').fill('sk-ant-made-up-good-walk')
  await page.keyboard.press('Enter')
  await page.getByText(/^Ready$/i).first().waitFor({ timeout: 75000 })
  await shot('06-connection-ready')
}
export async function compose(prompt, mode = 'ask') {
  await cy('new-conversation').click()
  await cy('prompt-input').fill(prompt)
  if (await cy('choose-' + mode).isVisible()) await cy('choose-' + mode).click()
  if (!(await cy('model-picker-panel').isVisible())) await cy('model-picker-face').click()
  const provider = cy('model-picker-choose-claude')
  if (await provider.isVisible()) await provider.click()
  await page.locator('[data-cy="model-picker-row"]:visible').filter({ hasText: /Haiku/i }).first().locator('input').click()
  await cy('model-picker-take').click()
}
