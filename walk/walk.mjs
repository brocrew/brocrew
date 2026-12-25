// A new person, or one coming from 0.2.71, meets the public plugins in the real app on a throwaway machine.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { pluginPage } from '../scripts/gates/plugin-packaged/cdp.mjs'
import { askTheAppToClose } from '../scripts/lib/windows-close.mjs'
const win = process.platform === 'win32', mode = process.argv[2], out = process.env.OUT
mkdirSync(out, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const say = (...a) => console.log('WALK', ...a)
const root = win ? join(process.env.APPDATA, '@brobot2') : join(homedir(), 'Library/Application Support/@brobot2')
let shot = 0, app, port, browser, page, exe = process.env.APP_EXE
const name = (n, end) => join(out, `${String(++shot).padStart(2, '0')}-${n}.${end}`)
/** The whole screen, as the person sees it: a plugin's own page is a view of its own. */
function screen(n) {
  const f = name(n, 'png')
  if (win) spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; $g=[Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Left,$b.Top,0,0,$i.Size); $i.Save('${f}')`])
  else spawnSync('screencapture', ['-x', f])
}
// A made-up site for the agent's Chrome. /in signs that browser in.
let sent = 'nothing'
const site = createServer((q, r) => { if (/^\/late/.test(q.url)) { say('LATE asked', q.url); setTimeout(() => { r.setHeader('content-type', 'text/csv'); r.setHeader('content-disposition', 'attachment; filename="late.csv"'); r.end('late,1\n') }, q.url === '/late4.csv' ? 240_000 : 90_000); return } if (q.url === '/order') { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html><title>Order</title><h1>Order</h1><form action="/ordered"><label>Your name <input name="who"></label><label>How many <input name="many" type="number"></label><button>Send order</button></form><a href="/price-list.csv" download>Price list</a>') } if (q.url.startsWith('/ordered')) { sent = q.url; r.setHeader('content-type', 'text/html'); return r.end('<title>Thanks</title><h1>Thank you</h1>') } if (q.url === '/price-list.csv') { r.setHeader('content-type', 'text/csv'); r.setHeader('content-disposition', 'attachment; filename="price-list.csv"'); return r.end('tea,2\ncake,3\n') } if (q.url === '/in') r.setHeader('set-cookie', 'who=fern; Max-Age=864000; Path=/'); r.setHeader('content-type', 'text/html'); r.end(`<title>Made-up shop</title><h1>Made-up shop</h1><p>Hello ${/who=(\w+)/.exec(q.headers.cookie ?? '')?.[1] ?? 'nobody'}</p>`) })
await new Promise((r) => site.listen(0, '127.0.0.1', r)); const at = `http://127.0.0.1:${site.address().port}`
async function start() {
  port = 9300 + Math.floor(Math.random() * 500)
  app = spawn(exe, [`--remote-debugging-port=${port}`, ...(win ? [] : ['--use-mock-keychain'])], { stdio: ['ignore', ...(outFile ? [openSync(outFile, 'a'), openSync(outFile, 'a')] : ['ignore', 'ignore'])] })
  app.on('exit', (c, s) => say('app ended', c, s))
  for (const until = Date.now() + 120_000; ; ) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break } catch (e) { if (Date.now() > until) throw e; await sleep(1000) } }
  for (const until = Date.now() + 60_000; ; ) { page = browser.contexts().flatMap((c) => c.pages()).find((p) => !/^(devtools|brocrew-plugin|about:blank)/.test(p.url()) && p.url() !== ''); if (page) break; if (Date.now() > until) throw new Error('no window: ' + browser.contexts().flatMap((c) => c.pages()).map((p) => p.url())); await sleep(500) }
  await page.waitForSelector('[data-cy="new-conversation"]', { timeout: 90_000 }); await sleep(4000)
}
const { openSync, cpSync } = await import('node:fs')
let outFile = join(out, 'app-said.txt')
async function quit() { const closingAt = Date.now(); await quitNow(); say('CLOSED in', ((Date.now() - closingAt - 4000) / 1000).toFixed(1), 's, code', app.exitCode) }
async function quitNow() {
  await browser.close().catch(() => {})
  if (win) askTheAppToClose(app.pid); else spawnSync('osascript', ['-l', 'JavaScript', 'walk/quit.js'])
  for (const until = Date.now() + 45_000; app.exitCode === null && app.signalCode === null && Date.now() < until; ) await sleep(300)
  if (app.exitCode === null && app.signalCode === null) { say('did not quit by itself; ending it'); if (win) spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']); else app.kill('SIGKILL') }
  await sleep(4000)
}
const visible = (s) => page.locator(s).first().isVisible().catch(() => false)
const list = () => page.evaluate(async () => { const a = await window.api.plugins.request({ kind: 'list' }); return a.cards?.map((c) => ({ id: c.id, state: c.state, installed: c.installed, v: c.installedVersion, update: c.updateVersion, pending: c.toolsPending, bad: c.toolsUnavailable, why: c.toolsCause ?? c.unavailableReason ?? c.startupDiagnostic })) ?? a })
async function openPlugins() {
  for (let i = 0; i < 20; i++) {
    if (await visible('[data-cy="setup-close"]')) await page.click('[data-cy="setup-close"]').catch(() => {})
    if (await visible('[data-cy="plugin-close"]')) await page.click('[data-cy="plugin-close"]').catch(() => {})
    if (await visible('[data-cy="plugins-section"]') && await visible('[data-cy="plugin-card"]')) return
    await page.click(await visible('[data-cy="settings-tab-plugins"]') ? '[data-cy="settings-tab-plugins"]' : '[data-cy="rail-settings"]', { timeout: 5000 }).catch((e) => say('settings:', String(e).split('\n')[0])); await sleep(1500)
  }
  throw new Error('the plugins page did not open')
}
const card = (id, cy) => `[data-plugin="${id}"] [data-cy="${cy}"]`
const cardText = async (id) => (await page.locator(`[data-plugin="${id}"]`).first().innerText().catch(() => '(no card)')).replace(/\s+/g, ' ')
const inPlugin = async (body) => { const p = await pluginPage(port); try { return await p.evaluate(body) } finally { p.close() } }
const pluginText = () => inPlugin(`await new Promise(r=>setTimeout(r,1500)); return document.body.innerText.replace(/\\s+/g,' ').slice(0,900)`).catch((e) => `(page: ${e.message})`)
async function install(id, action = 'install') {
  const t = Date.now(); await openPlugins()
  await page.click(card(id, `plugin-review-${action}`), { timeout: 20_000 })
  await page.waitForSelector(card(id, 'plugin-review-confirm') + ':not(:disabled)', { timeout: 180_000 })
  say(`${id}: before ${action}, the person reads:`, await cardText(id)); await page.screenshot({ path: name(`${id}-${action}-review`, 'png') })
  await page.click(card(id, 'plugin-review-confirm'))
  // Only the window is watched here, as a person does: asking the app for its list would cancel the consent just given.
  for (const until = Date.now() + 240_000; Date.now() < until; await sleep(500)) {
    if (await visible('[data-cy="plugin-configuration"]')) break
    if (await visible(card(id, 'plugin-configure')) && !(await visible(card(id, 'plugin-review-update'))) && /Running/.test(await page.locator(card(id, 'plugin-state')).first().innerText().catch(() => ''))) break
    const wrong = await page.locator('[data-cy="plugins-error"], [data-cy="plugin-start-error"]').allInnerTexts(); if (wrong.length) { say(`${id}: MESSAGE`, JSON.stringify(wrong)); await page.screenshot({ path: name(`${id}-message`, 'png') }); break }
  }
  const seconds = ((Date.now() - t) / 1000).toFixed(0); await sleep(3000)
  say(`${id}: ${action} took ${seconds} s:`, JSON.stringify((await list()).find?.((x) => x.id === id)))
  await sleep(2500)
}
async function configure(id) { if (!(await visible('[data-cy="plugin-configuration"]'))) { await openPlugins(); await page.click(card(id, 'plugin-configure')) } await page.waitForSelector('[data-cy="plugin-configuration"]', { timeout: 60_000 }); await sleep(3000) }
const done = async () => { await page.click('[data-cy="plugin-close"]').catch(() => {}); await sleep(1000) }
const firstUse = {
  chrome: async () => { say('chrome page:', await pluginText()); await inPlugin(`const n=document.getElementById('name'); n.value='fern'; document.getElementById('create').requestSubmit()`); await sleep(4000); say('chrome page after creating a profile:', await pluginText()); screen('chrome-page') },
  whatsapp: async () => { say('whatsapp page:', await pluginText()); await inPlugin(`document.getElementById('link-phone').click()`); for (let i = 0; i < 30; i++) { if (await inPlugin(`return !document.getElementById('pairing').hidden`)) break; await sleep(1000) } say('whatsapp page after Link a phone:', await pluginText(), '| code drawn:', await inPlugin(`return document.getElementById('code').width`)); screen('whatsapp-link-a-phone'); say('whatsapp: STOPPED at the code; no phone is linked') },
  google: async () => { say('google page:', await pluginText()); await inPlugin(`document.getElementById('connect').click()`); await sleep(12_000); say('google page after Connect account:', await pluginText()); screen('google-sign-in-in-the-browser'); say('google: STOPPED at the sign-in; no account is used'); app && spawnSync(win ? 'taskkill' : 'pkill', win ? ['/IM', 'msedge.exe', '/F'] : ['-x', 'Safari']) },
  elevenlabs: async () => { say('elevenlabs page:', await pluginText()); await inPlugin(`document.getElementById('key').value='sk_madeup0000000000000000000000000000000000000000'; document.getElementById('key-form').requestSubmit()`); for (let i = 0; i < 25; i++) { if (await inPlugin(`return document.getElementById('key-result').textContent`)) break; await sleep(1000) } say('elevenlabs page after a made-up key:', await pluginText()); screen('elevenlabs-made-up-key') },
}
// An agent, driven by a stand-in model, uses the plugin in a new conversation.
async function newConversation() {
  if (await visible('[data-cy="plugin-close"]')) await done()
  await page.click('[data-cy="new-conversation"]'); await sleep(2000)
}
async function choose() {
  if (await visible('[data-cy="choose-auto"]')) await page.locator('[data-cy="choose-auto"]').first().click().catch(() => {})
  const face = page.locator('[data-cy="model-picker-face"]').first()
  if (/choose a model/i.test(await face.innerText().catch(() => ''))) {
    await face.click(); await sleep(6000); await page.locator('[data-cy="model-picker-row"] input[type="radio"]').first().check({ timeout: 10_000, force: true }).catch(() => page.locator('[data-cy="model-picker-row"]').first().click({ timeout: 5000 })).catch((e) => say('no model row', String(e).split('\n')[0])); await sleep(800)
    const effort = page.locator('[data-cy="model-picker-efforts"] input, [data-cy="model-picker-effort"]').first(); if (await effort.count()) await effort.click({ force: true, timeout: 4000 }).catch(() => {}); await sleep(500)
    await page.locator('[data-cy="model-picker-take"]').first().click({ timeout: 5000 }).catch(() => {}); await sleep(1500)
  }
}
const log = () => { try { return readFileSync(process.env.MOCK_LOG, 'utf8') } catch { return '' } }
async function agent(plugin, tool, args) {
  await newConversation(); const before = log().length
  await page.fill('[data-cy="prompt-input"]', `CALL ${plugin}.${tool} ${JSON.stringify(args)}`, { timeout: 20_000 }); await choose()
  await page.click('[data-cy="send-prompt"]', { timeout: 15_000 }).catch((e) => say('no send', String(e).split('\n')[0]))
  let answer
  for (const until = Date.now() + 60_000; Date.now() < until; await sleep(1000)) { answer = /tool answered: (.*)/.exec(log().slice(before))?.[1]; if (answer) break }
  if (!answer) { await page.screenshot({ path: name(`no-answer-${plugin}-${tool}`, 'png') }); say(`agent: ${plugin}.${tool} NO ANSWER; the window says:`, (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(-600)) }
  else say(`agent: ${plugin}.${tool} ->`, answer.slice(0, 520))
  return answer ?? ''
}
async function uses(ids, signedIn) {
  if (ids.includes('chrome')) {
    await agent('chrome', 'open_tab', { profile: 'fern', url: `${at}/${signedIn ? '' : 'in'}` })
    const tabs = await agent('chrome', 'list_tabs', {}), tab = /t\d{1,5}(?=\\*")/.exec(tabs)?.[0]
    if (tab) { if (!signedIn) await agent('chrome', 'navigate', { tabId: tab, url: `${at}/` }); say('chrome: the made-up shop says', /Hello \w+/.exec(await agent('chrome', 'evaluate', { tabId: tab, expression: 'document.body.innerText' }))?.[0]) } screen('agent-used-chrome')
  }
  if (ids.includes('whatsapp')) await agent('whatsapp', 'list_chats', {})
  if (ids.includes('google')) await agent('google', 'list_accounts', {})
  if (ids.includes('elevenlabs')) await agent('elevenlabs', 'list_voices', {})
}
async function remove(id) {
  await openPlugins(); await page.click(card(id, 'plugin-uninstall')); await sleep(800); say(`${id}: before removal, the person reads:`, (await page.locator(card(id, 'plugin-confirmation')).innerText().catch(() => '')).replace(/\s+/g, ' ')); await page.screenshot({ path: name(`${id}-remove`, 'png') })
  await page.click(card(id, 'plugin-uninstall-confirm')); for (const until = Date.now() + 90_000; Date.now() < until; await sleep(1000)) if (!(await list()).find?.((c) => c.id === id)?.installed) break
  await sleep(1500); say(`${id}: after removal:`, JSON.stringify((await list()).find?.((c) => c.id === id)), 'notice:', JSON.stringify(await page.locator('[data-cy="plugins-removal-notice"], [data-cy="plugins-error"]').allInnerTexts()))
}
/** Program names only. */
const programs = () => { const r = spawnSync(win ? 'tasklist' : 'ps', win ? ['/FO', 'CSV', '/NH'] : ['-axo', 'ucomm='], { encoding: 'utf8' }).stdout; const c = {}; for (const l of r.split('\n')) { const n = win ? l.split('","')[0].replace('"', '') : l.trim(); if (/whatsapp-bridge|^node|brocrew|chrome/i.test(n)) c[n] = (c[n] ?? 0) + 1 } return JSON.stringify(c) }
const tree = (d, k = 0) => { try { return readdirSync(d, { withFileTypes: true }).flatMap((e) => [`${'  '.repeat(k)}${e.name}`, ...(e.isDirectory() && k < 3 && !/runtime|versions|packages|Cache|profiles/.test(e.name) ? tree(join(d, e.name), k + 1) : [])]) } catch { return [] } }
async function key() { say('key', JSON.stringify(await page.evaluate(() => window.api.runtime.setApiKey({ provider: 'codex', key: 'sk-fictional-walk-not-a-real-key' })).catch((e) => String(e)))); await sleep(4000); await page.reload().catch(() => {}); await sleep(6000) }
const part = async (what, run) => { try { await run() } catch (e) { say(`FAILED ${what}:`, String(e?.stack ?? e).slice(0, 700)); screen(`failed-${what}`); process.exitCode = 1 } }
const offered = async () => { await openPlugins(); for (let i = 0; i < 30 && !((await list()).length >= 3); i++) await sleep(1000); await page.screenshot({ path: name('plugins-list', 'png') }); const c = await list(); say('offered:', JSON.stringify(c)); return c.map((x) => x.id) }
const words = async (cy) => (await page.locator(`[data-cy="${cy}"]`).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
const waitFor = async (test, ms = 60_000) => { for (const until = Date.now() + ms; Date.now() < until; await sleep(300)) if (await test()) return true; return false }
const windowText = () => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 1500)).catch((e) => String(e))
/** What this computer can't reach, or asks itself for. */
const hosts = (names) => {
  if (win) spawnSync('powershell', ['-NoProfile', '-Command', `$f='C:\\Windows\\System32\\drivers\\etc\\hosts'; $t=@(Get-Content $f | Where-Object { $_ -notmatch 'github' }); ${names.map((n) => `$t += '127.0.0.1 ${n}';`).join(' ')} Set-Content $f $t; ipconfig /flushdns | Out-Null`])
  else spawnSync('sudo', ['sh', '-c', `grep -v github /etc/hosts > /tmp/h; ${names.map((n) => `echo '127.0.0.1 ${n}' >> /tmp/h;`).join(' ')} cat /tmp/h > /etc/hosts; dscacheutil -flushcache; killall -HUP mDNSResponder`])
}
const LIST = 'raw.githubusercontent.com', FILES = ['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']
const chromeAt = win ? '/c/Program Files/Google/Chrome' : '/Applications/Google Chrome.app', chromeGone = win ? '/c/Program Files/Google/Gone' : '/Applications/Gone.app'
const chromeAway = (away) => { const r = spawnSync('bash', ['-c', `${win ? '' : 'sudo '}mv "${away ? chromeAt : chromeGone}" "${away ? chromeGone : chromeAt}"`], { encoding: 'utf8' }); say('Chrome on this computer:', !away, r.stderr.trim().slice(0, 200)) }
const pluginsTab = async () => { if (await visible('[data-cy="setup-close"]')) await page.click('[data-cy="setup-close"]').catch(() => {}); await page.click('[data-cy="rail-settings"]'); await sleep(1500); await page.click('[data-cy="settings-tab-plugins"]'); await sleep(1500) }
const press = (id) => inPlugin(`document.getElementById('${id}').click()`)
const status = () => inPlugin(`return document.getElementById('status').textContent + ' | ' + document.body.innerText.replace(/\\s+/g,' ').slice(0,420)`).catch((e) => `(page: ${e.message})`)
const reviewOf = async (id) => { await page.click(card(id, 'plugin-review-install')); return waitFor(async () => (await visible(card(id, 'plugin-review-confirm') + ':not(:disabled)')) || (await words('plugins-error')).length > 0, 180_000) }
const openChrome = async () => inPlugin(`const b=[...document.querySelectorAll('#profiles button')].find((b)=>b.textContent==='Open window'); b.click(); await new Promise(r=>setTimeout(r,9000)); return document.getElementById('status').textContent`)
const cards = async () => { await openPlugins(); await sleep(1500); return (await page.locator('[data-cy="plugin-card"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')) }
const running = async (ids) => { for (let i = 0; i < 60; i++) { const c = await list(); if (ids.every((id) => c.find?.((x) => x.id === id && x.state === 'Running' && !x.pending))) return true; await sleep(1000) } return false }

// Card 1955, in the built app with all four plugins: the service can't start; no network at the start;
// one plugin updated and removed; and going back to older versions. MODE is before or after.
const ALL = ['chrome', 'whatsapp', 'google', 'elevenlabs'], after = process.env.MODE === 'after'
const plugins = join(root, 'plugins')
const owner = () => { try { return JSON.parse(readFileSync(join(plugins, 'supervisor/owner.json'), 'utf8')).phase } catch { return 'no record' } }
const serviceStopped = async () => { const ok = await waitFor(async () => owner() === 'stopped', 90_000); say('the plugin service is stopped:', ok, owner()); return ok }
const states = async () => JSON.stringify(await list())
const names = async () => page.locator('[data-cy="plugin-card"]').evaluateAll((all) => all.map((x) => x.getAttribute('data-plugin') ?? x.querySelector('[data-plugin]')?.getAttribute('data-plugin') ?? x.innerText.split('\n')[0]))
const texts = async () => (await page.locator('[data-cy="plugin-card"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))
const shown = async (when) => { say(`${when}: listed`, JSON.stringify(await names())); for (const t of await texts()) say(`${when}: |`, t); await page.screenshot({ path: name(when.replace(/\W+/g, '-'), 'png') }) }
const pluginsTabNow = async () => { for (let i = 0; i < 20 && !(await visible('[data-cy="plugins-section"]')); i++) { if (await visible('[data-cy="setup-close"]')) await page.click('[data-cy="setup-close"]').catch(() => {}); await page.click(await visible('[data-cy="settings-tab-plugins"]') ? '[data-cy="settings-tab-plugins"]' : '[data-cy="rail-settings"]', { timeout: 5000 }).catch(() => {}); await sleep(1200) } }
const OFFLINE = () => spawnSync('sudo', ['sh', '-c', `grep -v github /etc/hosts > /tmp/h; echo '127.0.0.9 raw.githubusercontent.com' >> /tmp/h; cat /tmp/h > /etc/hosts; dscacheutil -flushcache; killall -HUP mDNSResponder`])
await part('install', async () => { hosts([LIST]); await start(); await key(); for (const id of ALL) { await install(id); await done() } say('INSTALLED', await states()); await quit() })
await part('service', async () => {
  if (!(await serviceStopped())) return
  const holder = spawn(process.execPath, ['walk/hold.mjs', plugins, '45'], { stdio: 'inherit' }); await sleep(800)
  await start(); await pluginsTabNow(); await waitFor(async () => (await texts()).some((t) => /can't start/.test(t)), 40_000); await sleep(3000); await shown('SERVICE cannot start')
  await new Promise((r) => (holder.exitCode === null ? holder.once('exit', r) : r())); await page.locator('[data-cy="plugin-retry"]').first().click({ timeout: 10_000 }).catch((e) => say('no Try again', String(e).split('\n')[0]))
  say('SERVICE after Try again, all running:', await running(ALL)); await shown('SERVICE after Try again'); await quit()
})
// The start without a network is card 1956; the first change leaves it as it is.
if (process.env.OFFLINE_TOO !== 'no') await part('offline', async () => {
  await serviceStopped(); OFFLINE(); await start(); await sleep(12_000)
  say('OFFLINE an agent, before anyone opened Settings:', (await agent('chrome', 'list_browser_profiles', {})).slice(0, 300))
  await pluginsTabNow(); await sleep(9000); await shown('OFFLINE at the start'); say('OFFLINE all running:', JSON.stringify(await list()).match(/"state":"Running"/g)?.length ?? 0)
  hosts([LIST]); say('ONLINE again, all running within a minute:', await running(ALL)); await sleep(6000); await shown('ONLINE again'); await quit()
})
if (after) {
  await part('path', async () => {
    writeFileSync(process.env.NEW_LIST_FLAG, 'on'); await start(); await openPlugins()
    say('PATH update offered or done:', await waitFor(async () => (await visible(card('chrome', 'plugin-review-update'))) || (await cardText('chrome')).includes('0.1.43'), 60_000), await cardText('chrome'))
    if (!(await cardText('chrome')).includes('Running · 0.1.43')) await page.click(card('chrome', 'plugin-review-update')).catch(() => page.click(card('chrome', 'plugin-update')))
    say('PATH updated:', await waitFor(async () => (await cardText('chrome')).includes('Running · 0.1.43'), 120_000)); await remove('elevenlabs'); await shown('PATH after removing one'); await install('elevenlabs'); await done(); say('PATH installed again, all running:', await running(ALL)); await quit()
  })
  for (const [version, app] of [['0.2.89', process.env.APP_0289], ['0.2.82', process.env.APP_0282]]) await part(`back-${version}`, async () => {
    await serviceStopped(); exe = app; await start(); await openPlugins(); say(`BACK to ${version}, all running:`, await running(ALL), await states()); await shown(`BACK to ${version}`)
    say(`BACK to ${version}, an agent:`, (await agent('chrome', 'list_browser_profiles', {})).slice(0, 200)); await quit()
  })
  await part('forward', async () => { await serviceStopped(); exe = process.env.APP_EXE; await start(); await openPlugins(); say('FORWARD again, all running:', await running(ALL)); await quit() })
}
hosts([]); process.exit()
