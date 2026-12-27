// Starts the built app on made-up data and gives the walk its window helpers.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright'
import { HIDDEN_LAUNCH_ARG } from '../../../../scripts/lib/hidden-launch.mjs'
export const win = process.platform === 'win32'
export const out = resolve(process.env.WALK_OUT)
mkdirSync(out, { recursive: true })
export const desktop = resolve('apps/desktop')
export const say = (step, fact) => {
  const line = `WALK [${process.env.WALK_NAME}] ${step} ${JSON.stringify(fact)}`
  console.log(line)
  appendFileSync(join(out, 'walk.log'), `${new Date().toISOString()} ${line}\n`)
}
export const wait = (ms) => new Promise((done) => setTimeout(done, ms))
export const until = async (what, ms, ready) => {
  const end = Date.now() + ms
  for (;;) {
    const got = await ready()
    if (got) return got
    if (Date.now() > end) throw new Error(`waited ${ms} ms for ${what}`)
    await wait(300)
  }
}
// WALK_REAL: where a person's BroCrew keeps its data on Windows, so paths are as long as theirs.
export const home = process.env.WALK_REAL ? homedir() : join(homedir(), `walk ${process.env.WALK_NAME}`)
export const data = process.env.WALK_REAL ? join(home, 'AppData', 'Roaming', '@brobot2', process.env.WALK_REAL) : join(home, 'app data')
mkdirSync(data, { recursive: true })
if (win) for (const name of ['Roaming', 'Local']) mkdirSync(join(home, 'AppData', name), { recursive: true })
export const PORT = 18765
export const standinLog = join(out, `standin-${process.env.WALK_NAME}.jsonl`)
export function startStandin() {
  writeFileSync(standinLog, '')
  return spawn(process.execPath, [join(desktop, 'smoke/walk/standin.mjs'), String(PORT), standinLog], { stdio: 'inherit' })
}
export const heard = () => (existsSync(standinLog) ? readFileSync(standinLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
/** The two packaged apps: main as it was, and the change. */
let program = process.env.WALK_NEW
export const use = (build) => (program = process.env[`WALK_${build.toUpperCase()}`])
export async function open(at = data) {
  const from = Date.now()
  const app = await electron.launch({
    executablePath: resolve(program),
    args: [...(process.env.WALK_APPDIR ? [resolve(process.env.WALK_APPDIR), '--no-sandbox', '--password-store=basic'] : win ? [] : ['--use-mock-keychain']), `--user-data-dir=${at}`, HIDDEN_LAUNCH_ARG, ...(Number(process.env.WALK_SCALE || 1) > 1 ? [`--force-device-scale-factor=${process.env.WALK_SCALE}`] : [])],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: undefined,
      HOME: home,
      USERPROFILE: home,
      ...(win ? { APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') } : {}),
      ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT}`,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      DISABLE_AUTOUPDATER: '1',
      ...(process.env.CLAUDE_PROGRAM ? { PATH: `${resolve(process.env.CLAUDE_PROGRAM, '..')}${win ? ';' : ':'}${process.env.PATH}` } : {}),
    },
    timeout: 120_000,
  })
  app.process().stderr?.on('data', (d) => appendFileSync(join(out, 'app.log'), d))
  app.process().stdout?.on('data', (d) => appendFileSync(join(out, 'app.log'), d))
  const page = await app.firstWindow()
  page.setDefaultTimeout(45_000)
  await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 90_000 })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 1000)).catch(() => {})
  return { app, page, openedIn: Date.now() - from }
}
let shots = 0
export async function picture({ app, page }, name) {
  const path = join(out, `${process.env.WALK_NAME}-${String(++shots).padStart(2, '0')}-${name}.png`)
  await page.screenshot({ path, timeout: 7_000, animations: 'disabled' }).catch(async () => {
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')).catch(() => null)
    if (png) writeFileSync(path, Buffer.from(png, 'base64'))
  })
}
export async function storage({ page }) {
  await page.locator('[data-cy="rail-settings"]').click()
  await page.locator('[data-cy="settings-tab-storage"]').click()
  const row = page.locator('[data-part="temp-files"]')
  await row.waitFor({ state: 'visible', timeout: 90_000 })
  await wait(1500)
  return { row: (await row.innerText()).replace(/\s+/g, ' ') }
}
export async function storageInside({ page }) {
  await page.locator('[aria-label="Open Temporary files"]').click()
  await page.locator('[data-cy="storage-directory"]').waitFor({ state: 'visible' })
  await wait(1500)
  return page.locator('.drilled-row').evaluateAll((rows) => rows.map((r) => r.innerText.replace(/\s+/g, ' ')))
}
