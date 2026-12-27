// Ten things the window draws in more than one way, pictured in the running app.
// Hidden built app, own HOME and data root, made-up codex, no sign-in.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, openSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from 'playwright'

const R = process.env.WALK_DIR
const COUNT = Number(process.env.SEED_COUNT ?? 40)
const OUT = join(R, 'out')
const PRIVATE = join(R, 'private')
const PORT = Number(process.env.WALK_PORT ?? 9367)
const INSPECT = PORT + 1
const DESKTOP = resolve(import.meta.dirname, '..')
const data = join(R, 'data'), home = join(R, 'home'), work = join(R, 'work')
for (const d of [OUT, join(OUT, 'shots'), PRIVATE, data, home, work, join(R, 'tmp'), join(R, 'seed')]) mkdirSync(d, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (line) => { const t = `${new Date().toISOString()} ${line}`; appendFileSync(join(OUT, 'walk.log'), t + '\n'); console.log(t) }
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
// Names only, never command lines: the app this walk started and what that app started.
const family = (root) => { const rows = execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)); const mine = new Set([root]); for (let more = true; more; ) { more = false; for (const [pid, parent] of rows) if (mine.has(parent) && !mine.has(pid)) { mine.add(pid); more = true } } return [...mine] }
const shot = async (page, name, options = {}) => { await page.screenshot({ path: join(OUT, 'shots', `${name}.png`), ...options }); log(`screenshot shots/${name}.png`) }
async function until(what, fn, ms) {
  const end = Date.now() + ms
  while (Date.now() < end) { const v = await fn().catch(() => false); if (v) return v; await sleep(250) }
  throw new Error(`did not see ${what} within ${ms / 1000} s`)
}
async function inspector(expression) {
  const [target] = await (await fetch(`http://127.0.0.1:${INSPECT}/json/list`)).json()
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r, j) => { socket.onopen = r; socket.onerror = j })
  const reply = new Promise((r) => { socket.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id === 1) r(d) } })
  socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, includeCommandLineAPI: true, awaitPromise: true, returnByValue: true } }))
  const d = await reply
  socket.close()
  if (d.result?.exceptionDetails) throw new Error(d.result.exceptionDetails.exception?.description?.slice(0, 300))
  return d.result?.result?.value
}


const electron = createRequire(join(DESKTOP, 'package.json'))('electron')
const appEnv = { HOME: home, CFFIXED_USER_HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: join(R, 'tmp'), LANG: 'en_US.UTF-8' }
const launches = []
function launch(tag) {
  for (const p of [PORT, INSPECT]) if (spawnSync('/usr/sbin/lsof', ['-nP', `-iTCP:${p}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).stdout.trim() !== '') throw new Error(`port ${p} taken`)
  const args = [DESKTOP, `--user-data-dir=${data}`, '--brobot-hidden', '--use-mock-keychain', `--plugin-global-root=${join(R, 'plugins')}`, `--remote-debugging-port=${PORT}`, `--inspect=127.0.0.1:${INSPECT}`]
  const fd = openSync(join(OUT, `app-${tag}.log`), 'a')
  const child = spawn(electron, args, { env: appEnv, stdio: ['ignore', fd, fd] })
  child.unref()
  launches.push(child.pid)
  log(`app ${tag} launched: electron ${args.join(' ')}; HOME=CFFIXED_USER_HOME=${home}; pid ${child.pid}`)
  return child.pid
}
async function quit(pid, tag) {
  const mine = family(pid)
  if (alive(pid)) { process.kill(pid, 'SIGTERM'); log(`app ${tag}: SIGTERM to own pid ${pid}`) }
  for (let i = 0; i < 40 && mine.some(alive); i++) await sleep(500)
  for (const one of mine.filter(alive)) { process.kill(one, 'SIGKILL'); log(`app ${tag}: SIGKILL to own pid ${one}`) }
}
async function openWindow() {
  await until('debug port', async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok, 60_000)
  const app = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`)
  const page = await until('window', async () => app.contexts()[0]?.pages().find((p) => p.url().includes('index.html')), 30_000)
  await page.waitForSelector('[data-cy=side-rail]', { timeout: 90_000 })
  return { app, page }
}
const find = (dir, name, found = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) find(p, name, found)
    else if (e.name === name) found.push(p)
  }
  return found
}



const ID = { giver: 'made-up-giver', baker: 'made-up-baker', quiet: 'made-up-quiet', editor: 'made-up-editor' }
let app, page
const results = {}
async function step(name, fn) {
  try { results[name] = (await fn()) ?? 'ok'; log(`STEP ok ${name} ${JSON.stringify(results[name]).slice(0, 900)}`) }
  catch (error) {
    results[name] = `FAILED ${String(error).split('\n')[0].replace(/https?:\S+/g, '<link>').slice(0, 300)}`; log(`STEP ${results[name]} <- ${name}`)
    await shot(page, `zz-failed-${name}`).catch(() => {})
    const hooks = await page.evaluate(() => [...new Set([...document.querySelectorAll('[data-cy]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.cy))].slice(0, 260).join(' ')).catch(() => '')
    log(`   hooks: ${hooks}`)
  }
  await page.keyboard.press('Escape').catch(() => {}); await sleep(200)
}
const cy = (name) => page.locator(`[data-cy="${name}"]`)
async function cut(name, selector, pad = 10) {
  const one = page.locator(selector).filter({ visible: true }).first()
  await one.waitFor({ timeout: 8000 }); await one.scrollIntoViewIfNeeded().catch(() => {}); await sleep(250)
  const b = await one.boundingBox()
  await shot(page, name, { clip: { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + 2 * pad, height: b.height + 2 * pad } })
  return [Math.round(b.width), Math.round(b.height)]
}
const css = (selector, names) => page.locator(selector).filter({ visible: true }).first().evaluate((e, names) => { const s = getComputedStyle(e); return Object.fromEntries(names.map((n) => [n, s.getPropertyValue(n)])) }, names)
const rail = async (name) => { await cy(name).filter({ visible: true }).first().click(); await sleep(900) }
const open = async (id) => { await page.locator(`[data-cy=side-rail] [data-session-id="${id}"]`).first().click(); await sleep(1200); await cy('main-tab-conversation').click().catch(() => {}); if (!(await cy('session-drawer').or(page.locator('.session-drawer')).filter({ visible: true }).count())) { await cy('toggle-session-panel').click(); await sleep(700) } }
const drawer = async (id) => { await cy(`drawer-tab-${id}`).click(); await sleep(700) }
const hold = (pattern, ms) => inspector(`globalThis.__hold = (k) => ${pattern}.test(k) ? ${ms} : 0`)

try {
  let pid = launch('first'); ({ app } = await openWindow()); await sleep(3000)
  await app.close().catch(() => {}); await quit(pid, 'first')
  const dbs = [...find(home, 'brobot2.sqlite'), ...find(data, 'brobot2.sqlite')]
  if (dbs.length !== 1) throw new Error(`databases ${JSON.stringify(dbs)}`)
  execFileSync(process.execPath, [join(import.meta.dirname, 'bundle-seed.mjs'), join(R, 'seed')], { cwd: DESKTOP, stdio: 'inherit' })
  const args = [join(R, 'seed', 'seed.cjs'), dbs[0], join(DESKTOP, 'src/main/db/migrations'), work]
  const made = spawnSync(process.execPath, args, { cwd: DESKTOP, encoding: 'utf8' })
  if (made.status !== 0) throw new Error(`seed failed: ${made.stderr.slice(0, 1500)}`)
  log(made.stdout.trim().split('\n').pop())

  pid = launch('seeded'); ({ app, page } = await openWindow())
  log(`window ${JSON.stringify(await inspector(`(() => { const w = require('electron').BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')); w.setContentSize(1440, 1000); return w.getContentSize() })()`))}`)
  log(`channels ${await inspector(`(() => { const { ipcMain } = require('electron'); const h = ipcMain._invokeHandlers; for (const [k, f] of [...h]) h.set(k, async (...a) => { const d = globalThis.__hold?.(k) ?? 0; if (d) await new Promise((r) => setTimeout(r, d)); const made = globalThis.__answers?.[k]; return made ? made(...a) : f(...a) }); return [...h.keys()].join(' ') })()`)}`)
  await until('the made-up conversations on the rail', async () => (await page.locator(`[data-cy=side-rail] [data-session-id="${ID.giver}"]`).count()) > 0, 60_000)
  await sleep(2500)
  log(`theme ${JSON.stringify(await page.evaluate(() => ({ ...document.documentElement.dataset })))}`)
  await shot(page, '00-window')

  const size = async (width, height) => { await inspector(`(() => { const w = require('electron').BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html')); w.setContentSize(${width}, ${height}); return 1 })()`); await page.setViewportSize({ width, height }); await sleep(900) }
  await inspector(`(() => { const now = Date.now(), who = { conversation: '${ID.giver}', title: 'BroBot', named: 'W1 · Bakery website' }; const one = (id, title, next, given) => ({ id, kind: 'reminder', from: who, to: { kind: 'person' }, title, text: title, nextDueAt: next, dailyAt: null, everyHours: null, reminderOccurrences: [], held: null, lastDelivery: given ? { dueAt: given, deliveredAt: given, dismissed: true, needsToast: false, link: null } : null }); globalThis.__scheduled = [one('made-up-1', 'Order flour for Saturday', now + 7200000, null), one('made-up-2', 'Check the opening hours', now + 86400000, null), one('made-up-3', 'Send the price list', null, now - 86400000)]; const { ipcMain } = require('electron'); const h = ipcMain._invokeHandlers; const f = h.get('runtime:command'); h.set('runtime:command', async (e, input, ...rest) => input?.kind === 'readScheduledWork' ? __scheduled : f(e, input, ...rest)); return 1 })()`)
  await page.reload(); await page.waitForSelector('[data-cy=side-rail]', { timeout: 90_000 }); await sleep(3000)
  // Tabs in every place: how to get there, and the strip.
  const strip = (hook) => page.locator('[role=tablist]').filter({ has: page.locator(`[data-cy^="${hook}"]`) }).filter({ visible: true }).first()
  const places = {
    conversation: { hook: 'main-tab-', go: async () => { await open(ID.baker) } },
    'drawer-count': { hook: 'drawer-tab-', go: async () => { await open(ID.giver); await drawer('open') } },
    'drawer-dot': { hook: 'drawer-tab-', go: async () => { await open(ID.baker); await drawer('work') } },
    settings: { hook: 'settings-tab-', go: async () => { await rail('rail-settings'); await cy('settings-tab-general').click(); await sleep(500) } },
    team: { hook: 'team-tab-', go: async () => { await rail('rail-team'); await cy('team-tab-roster').click(); await sleep(500) } },
    'tool-run': { hook: 'tool-run-tab-', go: async () => { await open(ID.baker); const head = page.locator('.tool-run > button.head').filter({ visible: true }).first(); if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click(); await sleep(500); await head.scrollIntoViewIfNeeded() } },
    'tool-run-many': { hook: 'tool-run-tab-', go: async () => { await open(ID.quiet); const head = page.locator('.tool-run > button.head').filter({ visible: true }).first(); if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click(); await sleep(500); await head.scrollIntoViewIfNeeded() } },
    waiting: { hook: 'waiting-pill-', go: async () => { await rail('rail-waiting'); await sleep(900); await cy('waiting-pill-todo').or(cy('waiting-pill-questions')).first().click() } },
    scheduled: { hook: 'scheduled-tab-', go: async () => { await rail('rail-scheduled'); await sleep(900) } },
    'agent-page': { hook: 'profile-tab-', go: async () => { await open(ID.baker); await drawer('open'); await cy('agent-book-button').filter({ visible: true }).first().click(); await sleep(900) } },
    'what-it-receives': { hook: 'input-tab-', go: async () => { await open(ID.baker); await drawer('info'); await page.locator('[data-cy="told-index-title"]').filter({ visible: true }).first().click(); await sleep(1500) } },
  }
  if (process.env.ONLY) for (const name of Object.keys(places)) if (!process.env.ONLY.split(' ').includes(name)) delete places[name]
  if (process.env.MENU) {
    const focused = () => page.evaluate(() => { const e = document.activeElement; return e ? (e.dataset?.cy ?? e.tagName.toLowerCase()) : 'nothing' })
    const marked = () => page.evaluate(() => ({ menu: [...document.querySelectorAll('[data-cy=side-rail] .rail-item.active')].map((e) => e.dataset.cy), tab: [...document.querySelectorAll('[role=tablist][aria-label="Settings sections"] [aria-selected=true]')].map((e) => e.textContent.trim()) }))
    const RAIL_SCROLL = '[data-cy=side-rail] .rail-scroll'
    for (const [word, w, h] of [['1320', 1320, 840], ['860', 860, 840]]) await step(`keyboard-${word}`, async () => {
      await size(w, h); await open(ID.baker)
      await cy('rail-collapse').or(page.locator('[data-cy=side-rail] [aria-expanded]')).first().focus()
      const order = []
      for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); order.push(await focused()) }
      const got = { order }
      for (const target of ['rail-plugins', 'rail-settings', 'rail-waiting']) {
        if (!(await cy(target).count())) { got[target] = 'not there'; continue }
        await cy(target).focus(); await page.keyboard.press('Enter'); await sleep(1200)
        got[target] = { ...(await marked()), focus: await focused() }
      }
      got.aria = await cy('side-rail').ariaSnapshot().then((t) => t.split('\n').slice(0, 16).join(' | '))
      return got
    })
    for (const theme of ['crew-night', 'classic']) {
      await page.keyboard.press('Escape'); await page.evaluate((id) => window.api.themes.set(id), theme); await sleep(1500)
      for (const [word, w, h] of [['1320', 1320, 840], ['860', 860, 840]]) await step(`menu-${theme}-${word}`, async () => {
        await size(w, h); await open(ID.giver); await page.mouse.move(w - 2, h - 2)
        const rail = page.locator('[data-cy=side-rail]')
        const b = await rail.boundingBox()
        const clip = { x: 0, y: b.y, width: Math.ceil(b.width), height: Math.min(h - b.y, Math.ceil(b.height)) }
        await page.locator(RAIL_SCROLL).evaluate((e) => { e.scrollTop = 0 }); await sleep(300)
        await shot(page, `menu-${theme}-${word}-top`, { clip })
        const moved = await page.locator(RAIL_SCROLL).evaluate((e) => { e.scrollTop = e.scrollHeight; return e.scrollTop }); await sleep(500)
        await shot(page, `menu-${theme}-${word}-scrolled`, { clip })
        await shot(page, `window-menu-${theme}-${word}`)
        return { width: clip.width, scrolledBy: moved, waitingInSight: await cy('rail-waiting').evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && e.closest('.rail-scroll') === null }) }
      })
      await step(`menu-plugins-open-${theme}`, async () => {
        if (!(await cy('rail-plugins').count())) return 'no Plugins row here'
        await size(1320, 840); await cy('rail-plugins').click(); await sleep(2500); await page.mouse.move(1318, 838)
        await shot(page, `menu-plugins-open-${theme}`)
        return marked()
      })
    }
  }
  if (process.env.FILES) {
    const listed = () => page.evaluate(() => ({ menu: [...document.querySelectorAll('[data-cy=side-rail] .rail-item.active')].map((e) => e.dataset.cy), heading: document.querySelector('[data-cy=documents-heading]')?.textContent ?? null, rows: [...document.querySelectorAll('[data-cy=documents-list] [data-cy=document-row]')].filter((e) => e.checkVisibility()).length, empty: document.querySelector('[data-cy=documents-empty]')?.textContent?.trim() ?? null, viewer: Boolean(document.querySelector('[data-cy=canonical-document-viewer]')) }))
    await inspector(`(() => { const { ipcMain } = require('electron'); const h = ipcMain._invokeHandlers; const f = h.get('runtime:command'); const now = Date.now(); globalThis.__docs = []; h.set('runtime:command', async (e, input, ...rest) => input?.kind === 'documents' ? __docs : f(e, input, ...rest)); return 1 })()`)
    for (const theme of ['crew-night', 'classic']) {
      await page.keyboard.press('Escape'); await page.evaluate((id) => window.api.themes.set(id), theme); await sleep(1500)
      for (const [word, w, h] of [['1320', 1320, 840], ['860', 860, 840]]) await step(`files-empty-${theme}-${word}`, async () => {
        await size(w, h); await rail('rail-team'); await rail('rail-files'); await sleep(900); await page.mouse.move(w - 2, h - 2)
        await shot(page, `files-empty-${theme}-${word}`)
        return listed()
      })
    }
    await inspector(`(() => { const now = Date.now(); const one = (id, title, name, form, about, conversation, ago) => ({ id, title, name, about, path: '/fictional/bakery/' + name, form, opens: 'preview', updatedAt: now - ago, server: null, conversations: [conversation], shownAt: now - ago }); globalThis.__docs = [one('doc_1', 'Website progress', 'progress.md', 'markdown', 'What is done and what is left', '${ID.giver}', 600000), one('doc_2', 'Prices and opening hours', 'prices.html', 'page', 'For Saturday and Sunday', '${ID.baker}', 3600000), one('doc_3', 'Flour order', 'order.pdf', 'pdf', null, '${ID.quiet}', 86400000)]; return 1 })()`)
    for (const theme of ['crew-night', 'classic']) {
      await page.evaluate((id) => window.api.themes.set(id), theme); await sleep(1500)
      for (const [word, w, h] of [['1320', 1320, 840], ['860', 860, 840]]) await step(`files-list-${theme}-${word}`, async () => {
        await size(w, h); await rail('rail-team'); await rail('rail-files'); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(1200); await page.mouse.move(w - 2, h - 2)
        await shot(page, `files-list-${theme}-${word}`)
        return listed()
      })
    }
    await step('files-mouse-open-and-close', async () => {
      await size(1320, 840); await rail('rail-files'); await page.locator('[data-cy=documents-list] [data-cy=document-row]').filter({ visible: true }).first().click(); await sleep(1500)
      const open = await listed(); await shot(page, 'files-one-open'); await page.keyboard.press('Escape'); await sleep(900)
      return { open, closed: await listed() }
    })
    await step('files-keyboard-no-conversation', async () => {
      await size(1320, 840); await rail('rail-team'); await cy('rail-sessions').focus(); await page.keyboard.press('Tab')
      const focus = await page.evaluate(() => document.activeElement?.dataset?.cy)
      await page.keyboard.press('Enter'); await sleep(1200)
      return { focus, ...(await listed()) }
    })
    await step('files-after-a-conversation', async () => {
      await size(1320, 840); await open(ID.baker); await cy('main-tab-files').click(); await sleep(900); const tab = await listed(); await shot(page, 'files-tab-in-conversation'); await rail('rail-files'); await sleep(900); await cy('nav-back').click(); await sleep(900)
      const back = await page.evaluate(() => [...document.querySelectorAll('[role=tab][aria-selected=true]')].map((e) => e.textContent.trim()))
      return { tab, back }
    })
  }
  const SIZES = [['1600', 1600, 900], ['1320', 1320, 840], ['860', 860, 840]]
  for (const theme of ['crew-night', 'classic']) {
    await page.keyboard.press('Escape'); await page.evaluate((id) => window.api.themes.set(id), theme); await sleep(1500)
    for (const [name, { hook, go }] of Object.entries(places)) await step(`${name}-${theme}`, async () => {
      const got = {}
      for (const [word, w, h] of SIZES) {
        await page.keyboard.press('Escape'); await sleep(300); await page.keyboard.press('Escape'); await size(w, h); await go()
        if (word === '860' && /^(conversation|tool-run)/.test(name) && (await page.locator('.session-drawer').filter({ visible: true }).count())) { await cy('toggle-session-panel').click(); await sleep(700) }
        const s = strip(hook)
        if (!(await s.count())) { if (name.startsWith('drawer')) { await cy('toggle-session-panel').click().catch(() => {}); await sleep(600) } if (!(await strip(hook).count())) { got[word] = 'no strip here'; continue } }
        await s.scrollIntoViewIfNeeded().catch(() => {}); await page.mouse.move(2, h - 2)
        const b = await s.boundingBox(); await shot(page, `${name}-${theme}-${word}`)
        const x = Math.max(0, b.x - 24), y = Math.max(0, b.y - 56)
        await shot(page, `cut-${name}-${theme}-${word}`, { clip: { x, y, width: Math.min(w - x, b.width + 48), height: Math.min(h - y, b.height + 150) } })
        got[word] = await s.evaluate((e) => { const r = e.getBoundingClientRect(); const tabs = [...e.querySelectorAll('[role=tab]')].map((t) => t.getBoundingClientRect()); return { box: [Math.round(r.width), Math.round(r.height)], rows: new Set(tabs.map((t) => Math.round(t.top))).size, cutOff: tabs.filter((t) => t.right > Math.min(innerWidth, r.right) + 1).length, slidesBy: e.scrollWidth - e.clientWidth } })
      }
      // Keyboard and mouse, once a place: arrows, Home, End and the wrap, one Tab stop, a click.
      if (theme === 'crew-night' && name !== 'waiting') {
        await page.keyboard.press('Escape'); await sleep(300); await page.keyboard.press('Escape'); await size(1320, 840); await go()
        const row = strip(hook)
        const facts = () => row.evaluate((e) => { const t = [...e.querySelectorAll('[role=tab]')]; return `${t.findIndex((x) => x.getAttribute('aria-selected') === 'true')}/${t.indexOf(document.activeElement)}/${t.filter((x) => x.tabIndex === 0).length} of ${t.length}` })
        const keys = []
        await row.locator('[role=tab][aria-selected=true]').focus()
        for (const key of ['Home', 'ArrowRight', 'End', 'ArrowRight', 'ArrowLeft', 'ArrowDown', 'Home']) { await page.keyboard.press(key); await sleep(350); keys.push(`${key} ${await facts()}`) }
        await page.keyboard.press('Tab'); await sleep(200); keys.push(`Tab leaves ${await facts()}`)
        await page.keyboard.press('Shift+Tab'); await sleep(200); keys.push(`Shift+Tab returns ${await facts()}`)
        await row.locator('[role=tab]').nth(1).click(); await sleep(500); keys.push(`click second ${await facts()}`)
        got.keys = keys
      }
      return got
    })
  }
  if (process.env.DISK) {
    // The strip Pause already draws, borrowed with other words: nothing about the disk is built yet.
    const LINE = 'Less than 5 GiB free on this disk. If it fills up, agents’ work can’t be saved.'
    await open(ID.baker)
    // The strip's own look, without pausing: its scoped style, found in the page's style sheets.
    const scope = await page.evaluate(() => { for (const sheet of document.styleSheets) for (const rule of sheet.cssRules) { const found = /\.paused-strip\[(data-v-[0-9a-f]+)\]/.exec(rule.selectorText ?? ''); if (found) return found[1] } return null })
    if (!scope) throw new Error('no style for the strip')
    const put = () => page.evaluate(([scope, line]) => { const make = (tag, words) => { const e = document.createElement(tag); e.setAttribute(scope, ''); if (words) e.textContent = words; return e }; const strip = make('div'); strip.className = 'paused-strip'; strip.dataset.cy = 'disk-line'; strip.append(make('span', line), make('button', 'Open Storage')); document.querySelector('[data-cy=app-titlebar]').after(strip) }, [scope, LINE])
    const drop = () => page.evaluate(() => document.querySelector('[data-cy=disk-line]')?.remove())
    for (const theme of ['crew-night', 'classic']) await step(`disk-${theme}`, async () => {
      await page.keyboard.press('Escape'); await sleep(400); await page.keyboard.press('Escape'); await page.evaluate((id) => window.api.themes.set(id), theme); await sleep(1500)
      await open(ID.baker); await page.mouse.move(2, 890); await sleep(400)
      await shot(page, `disk-conversation-${theme}-today`)
      await put(); await sleep(500); await shot(page, `disk-conversation-${theme}-new`); await drop()
      await rail('rail-settings'); await cy('settings-tab-storage').click(); await sleep(6000)
      await page.evaluate(() => { for (const e of document.querySelectorAll('.storage-overview span')) if (e.textContent.includes('free on this disk')) e.textContent = '3.0 GiB free on this disk.' })
      await put(); await sleep(500); await shot(page, `disk-storage-${theme}-new`); await drop()
      return 'taken'
    })
  }
} catch (error) { log(`WALK FAILED: ${String(error.stack ?? error)}`) } finally {
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1))
  await app?.close().catch(() => {})
  for (const pid of launches) await quit(pid, 'end')
}
