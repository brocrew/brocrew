import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const R = process.env.WALK_DIR, OUT = join(R, 'out'), PORT = 9367, INSPECT = 9366
const DESKTOP = process.env.APP_DIR ?? resolve(import.meta.dirname, '..')
const OTHERS = Number(process.env.OTHERS ?? 20), HISTORY = Number(process.env.HISTORY ?? 14), SECONDS = Number(process.env.SECONDS ?? 30), ROUNDS = Number(process.env.ROUNDS ?? 2)
const data = join(R, 'data'), home = join(R, 'home'), work = join(R, 'work')
for (const d of [OUT, data, home, work, join(R, 'tmp')]) mkdirSync(d, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (line) => { const t = `${new Date().toISOString().slice(11, 23)} ${line}`; appendFileSync(join(OUT, 'measure.log'), t + '\n'); console.log(t) }
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
async function until(what, fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn().catch(() => false); if (v) return v; await sleep(250) } throw new Error(`did not see ${what} within ${ms / 1000} s`) }
async function inspector(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT}/json/list`)).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r, j) => { socket.onopen = r; socket.onerror = j })
  const reply = new Promise((r) => { socket.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) r(d) } })
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  const d = await reply; socket.close(); return d.result?.result?.value
}
const EXE = process.env.APP_EXE
const electron = EXE ?? createRequire(join(DESKTOP, 'package.json'))('electron')
const env = process.platform === 'win32'
  ? { ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') }
  : { HOME: home, CFFIXED_USER_HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: join(R, 'tmp'), LANG: 'en_US.UTF-8' }
if (process.platform === 'win32') for (const d of [env.APPDATA, env.LOCALAPPDATA]) mkdirSync(d, { recursive: true })
const fd = openSync(join(OUT, 'app.log'), 'a')
const child = spawn(electron, [...(EXE ? [] : [DESKTOP]), `--user-data-dir=${data}`, '--brobot-hidden', '--use-mock-keychain', ...(process.env.SHOW === '1' ? ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'] : []), `--remote-debugging-port=${PORT}`, `--inspect=127.0.0.1:${INSPECT}`], { env, stdio: ['ignore', fd, fd] })
let going = true
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) : null }
const sum = (xs) => ({ n: xs.length, p50: q(xs, 0.5), p90: q(xs, 0.9), max: q(xs, 1) })
const done = () => { try { return readFileSync(join(R, 'fake-codex.log'), 'utf8').split('\n').filter((l) => l.includes('TURN COMPLETED')) } catch { return [] } }
const results = []
try {
  await until('debug port', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok, 60_000)
  const app = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = await until('window', async () => app.contexts()[0]?.pages().find((p) => p.url().includes('index.html')), 30_000)
  await page.waitForSelector('[data-cy=side-rail]', { timeout: 90_000 })
  log(`window ${JSON.stringify(await inspector(`(() => { const w = require('electron').BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')); w.setContentSize(1440, 900); ${process.env.SHOW === '1' ? 'w.showInactive(); w.moveTop();' : ''} return [...w.getContentSize(), w.isVisible()] })()`))}`)
  // The page for a new conversation, in the states a new person meets it, each at an ordinary and a narrow width.
  const size = (w, h) => inspector(`(() => { const w = require('electron').BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')); w.setContentSize(${w}, ${h}); return 1 })()`)
  const cy = (n) => page.locator(`[data-cy="${n}"]:visible`).first(), says = () => page.evaluate(() => document.querySelector('main')?.innerText.replace(/\s+/g, ' ').slice(0, 700))
  const look = async (name) => { for (const [w, h, wide] of [[1440, 900, 'ordinary'], [800, 640, 'narrow']]) { await size(w, h); await sleep(900); await page.screenshot({ path: join(OUT, `new-${name}-${wide}.png`) }); if (wide === 'ordinary') log(`${name} SAYS ${await says()}`) } await size(1440, 900); await sleep(400)
    log(`${name} CONTROLS ${JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('main button, main a, main textarea')].filter((e) => e.checkVisibility()).map((e) => `${e.tagName === 'TEXTAREA' ? 'FIELD ' + e.placeholder : e.innerText.trim().replace(/\s+/g, ' ')}${e.disabled ? ' (off)' : ''}`).filter(Boolean)))}`) }
  const home = async () => { await cy('new-conversation').click({ timeout: 10_000 }).catch(() => page.getByText('New conversation', { exact: false }).first().click()); await sleep(1500) }
  await sleep(6000); await home(); await look('nothing-set-up')
  // The first server is added, and Settings is left before it is Ready: its address answers nobody.
  for (const provider of ['claude', 'codex']) {
    await cy('rail-settings').click(); await sleep(1800); const added = await page.evaluate((p) => window.api.runtime.addServerConnection({ provider: p, name: 'Build server', host: '192.0.2.7' }).then((x) => ({ id: x.id, said: JSON.stringify(x).slice(0, 220) }), (e) => ({ said: `refused ${String(e).slice(0, 300)}` })), provider); log(`server for ${provider}: ${added.said}`)
    await sleep(600); await home(); await look(`server-${provider}-at-once`); await sleep(30_000); await look(`server-${provider}-later`)
    // The page is left and opened again, as somebody does who thinks that helps.
    await cy('rail-waiting').click().catch(() => {}); await sleep(1200); await home(); await look(`server-${provider}-again`)
    if (added.id) log(`removed ${provider}: ${await page.evaluate((c) => window.api.runtime.removeProviderConnection(c).then(() => 'yes', (e) => String(e).slice(0, 200)), { provider, connectionId: added.id })}`); await sleep(1500)
  }
  log('ROWS ' + JSON.stringify((await page.evaluate(() => window.api.runtime.providerConnections())).map((r) => [r.provider, r.name, r.sshHost, r.enabled])))
  // With a key a message can be written.
  await page.evaluate(() => window.api.runtime.setApiKey({ provider: 'codex', connectionId: 'codex:api-key', key: 'sk-proj-fictional-0000000000000000' }).catch(() => {})); await sleep(4000); await home(); await look('with-a-key')
} catch (e) { log(`FAILED ${String(e.stack ?? e).slice(0, 700)}`); await 0; process.exitCode = 1 } finally {
  const pid = child.pid; child.kill(); await sleep(3000); if (alive(pid) && process.platform === 'win32') try { execFileSync('taskkill', ['/pid', String(pid), '/T', '/F']) } catch {}
  log('THE END'); process.exit()
}
