import { _electron } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
const here = resolve(import.meta.dirname, '../../..'), shots = join(here, 'shots'); mkdirSync(shots, { recursive: true })
const KIND = process.env.KIND, root = realpathSync(mkdtempSync(join(tmpdir(), 'a-'))), t0 = Date.now()
const CASE = KIND === 'restart' ? 'program' : KIND.startsWith('gap') ? 'network' : KIND.startsWith('local') ? 'program' : KIND
let mark = t0
const log = (...said) => console.log('STEP', ((Date.now() - t0) / 1000).toFixed(1) + 's', `[${((Date.now() - mark) / 1000).toFixed(0)}]`, ...said)
const sh = (...args) => { try { return execFileSync(join(here, 'measure/servers.sh'), args, { encoding: 'utf8', timeout: 90000, maxBuffer: 200 * 1024 * 1024 }).trim() } catch (e) { return 'FAILED ' + String(e.stdout ?? '') + String(e.stderr ?? e).slice(0, 300) } }
let appDir = join(here, process.env.PART === 'older' || (process.env.PART === 'red' && process.env.QUEUE === '1') || (process.env.PART === 'rules' && process.env.QUEUE === '1') || (process.env.PART === 'asks' && process.env.QUEUE === '3') ? 'other/apps/desktop' : 'apps/desktop')
const open = async () => {
  const app = await _electron.launch({ args: [appDir, `--user-data-dir=${join(root, 'data')}`, '--no-sandbox', '--password-store=basic', ...(/drawings|seen/.test(process.env.PART ?? '') ? ['--force-device-scale-factor=2'] : [])], executablePath: process.env.ELECTRON, env: { ...process.env, HOME: root, ANTHROPIC_BASE_URL: 'http://127.0.0.1:8765' }, timeout: 60000 })
  app.process().stdout.on('data', (d) => String(d).split('\n').filter((l) => /server|link|remote|interrupt|stop|clos|wait|put away|reopen|quit|shut/i.test(l)).forEach((l) => log('APP', l.slice(0, 260))))
  app.process().stderr.on('data', (d) => String(d).split('\n').filter((l) => /runtime|server|quit|shut/i.test(l) && !/dbus|gpu|gl_|vaapi/i.test(l)).forEach((l) => log('APPERR', l.slice(0, 260))))
  const page = await app.firstWindow(); await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 60000 }); await page.setViewportSize({ width: 1280, height: 860 }).catch(() => {})
  return { app, page }
}
let { app, page } = await open()
const wait = (ms) => page.waitForTimeout(ms)
const shot = async (name) => { await page.screenshot({ path: join(shots, `${KIND}-${name}.png`) }).catch(() => {}) }
const words = async (sel = 'body') => (await page.locator(sel).first().innerText({ timeout: 5000 })).replace(/\s+/g, ' ').trim()
const press = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.click(); return 'ok' }, sel)
const ids = () => page.evaluate(() => [...document.querySelectorAll('[data-cy^=open-session-]')].map((e) => e.dataset.cy.slice(13)))
const conv = {}
let starting = null
const cancel = () => page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => e.innerText.trim() === 'Cancel' && e.offsetParent); if (!b) return 'none'; b.click(); return 'ok' })
const start = async (name, tile, box, model, text, mode = 'ask') => {
  const before = new Set(await ids()), did = []
  did.push(await press('[data-cy=new-conversation]')); await wait(1200)
  did.push(await press('[data-cy=model-picker-face]')); await wait(1000)
  did.push(await press(`[data-cy=model-picker-choose-${tile}]`)); await wait(1000)
  const pickBox = () => page.evaluate((box) => { const l = [...document.querySelectorAll('[data-cy=model-picker-connection]')].find((e) => e.textContent.includes(box)); if (!l) return 'none'; (l.querySelector('input') ?? l).click(); return 'ok' }, box)
  let picked = 'none'; await until(async () => (picked = await pickBox()) === 'ok', 45); did.push(picked); await wait(1500)
  await until(async () => (await page.locator('[data-cy=model-picker-row]').count()) > 0, 45)
  did.push(await page.evaluate((m) => { const all = [...document.querySelectorAll('[data-cy=model-picker-row]')]; const r = all.find((x) => new RegExp(m, 'i').test(x.dataset.model)) ?? all[0]; if (!r) return 'none'; (r.querySelector('input') ?? r).click(); return r.dataset.model }, model)); await wait(500)
  did.push(await press('[data-cy=model-picker-take]')); await wait(1000)
  if (await page.locator('[data-cy=prompt-input]').first().fill(text, { timeout: 5000 }).then(() => false, () => true)) return log('START', name, did.join(' '), 'the box takes no words |', await main())
  await wait(400)
  did.push(await press(`[data-cy=choose-${mode}]`)); await wait(400)
  if (await page.locator('[data-cy=server-folder]').count()) await page.locator('[data-cy=server-folder]').first().fill('/home/walk/w')
  await until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled()), KIND === 'local' ? 45 : 2); did.push(await press('[data-cy=send-prompt]')); await wait(1500)
  const fresh = (await ids()).filter((id) => !before.has(id)); conv[name] = fresh[0]
  log('START', name, did.join(' '), conv[name] ?? 'no row yet', JSON.stringify(await page.locator('[data-cy=send-blocked]').allInnerTexts().catch(() => [])))
}
const go = async (name) => { const r = await press(`[data-cy="open-session-${conv[name]}"]`); await wait(700); return r }
const quitAndOpen = async (then) => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); ({ app, page } = await open()); await wait(5000); await then() }
const main = async () => { const t = await words('main').catch((e) => 'no main ' + String(e).slice(0, 80)); return t.length > 900 ? t.slice(0, 160) + ' … ' + t.slice(-700) : t }
const buttons = () => page.evaluate(() => ['stop-now', 'interrupt-session', 'queue-prompt', 'send-prompt', 'interrupt-send-prompt'].filter((c) => { const e = document.querySelector(`[data-cy=${c}]`); return e && !e.disabled }).join(','))
// A conversation whose start has no answer yet has no row: it is on the page for a new one.
const see = async (name, when, picture = false) => { if (!conv[name] && starting !== name) return log('SEE', name, when, 'no conversation'); if (conv[name]) await go(name); else { await press('[data-cy=new-conversation]'); await wait(700) } log('SEE', name, when, '|', await main(), '| buttons', await buttons()); if (picture) await shot(`${name}-${when}`) }
const say = async (name, text, how = 'send-prompt') => {
  await go(name); if (await page.locator('[data-cy=prompt-input]').first().fill(text, { timeout: 5000 }).then(() => false, () => true)) return log('SAY', name, text, 'the box takes no words |', await main())
  await wait(300)
  let did = await press(`[data-cy=${how}]`); if (did === 'none') did = 'queued ' + (await press('[data-cy=queue-prompt]'))
  log('SAY', name, text, how, did); await wait(800)
}
const stop = async (name) => { await go(name); const at = Date.now(); const did = await press('[data-cy=interrupt-session]'); log('STOP', name, did); await wait(600); return at }
const until = async (test, s) => { const from = Date.now(); while (Date.now() - from < s * 1000) { if (await test().catch(() => false)) return ((Date.now() - from) / 1000).toFixed(1) + 's'; await wait(500) } return 'not in ' + s + 's' }
const at = async (s) => { const left = mark + s * 1000 - Date.now(); if (left > 0) await wait(left) }
const rail = async () => log('RAIL', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy^=open-session-]')].map((e) => e.dataset.cy.slice(13, 21) + ' ' + (e.closest('li') ?? e).innerText.replace(/\s+/g, ' ').slice(0, 130)))))
const both = ['claude-box', 'codex-box']
try {
  for (const [provider, name, host] of [['claude', 'Claude box', 'claude-box'], ['codex', 'Codex box', 'codex-box'], ['codex', 'Helper box', 'helper-box'], ...(KIND === 'every' ? [['claude', 'Second box', 'helper-box']] : [])]) {
    const a = await page.evaluate((c) => window.api.runtime.addServerConnection(c), { provider, name, host }); log('added', provider, a.id)
  }
  const rows = (tile) => page.evaluate(() => [...document.querySelectorAll('[data-cy=provider-connection]')].map((e) => e.textContent.replace(/\s+/g, ' ').slice(0, 200)).filter((x) => /box/.test(x)))
  const settle = async (want) => {
    await press('[data-cy=rail-settings]'); await wait(800); await press('[data-cy=settings-tab-providers]'); await wait(800)
    for (const tile of ['claude', 'codex']) { await press(`[data-cy=provider-tile-${tile}]`); await wait(800); if (want === /Ready/) { /* asked below */ }
      await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === 'Check again').forEach((b) => b.click()))
      log(tile, await until(async () => { const s = await rows(); if (s.length === 0) { await press('[data-cy=rail-settings]'); await wait(400); await press('[data-cy=settings-tab-providers]'); await wait(500); await press(`[data-cy=provider-tile-${tile}]`) } return s.length > 0 && s.every((x) => want.test(x)) }, KIND === 'local-short' ? 60 : 240), JSON.stringify(await rows())) }
  }
  await settle(/Not signed in|Ready/)
  for (const b of [...both, 'helper-box']) log('login', b, sh('login', b))
  await settle(/Ready/)
  if (KIND === 'every') {
    // One hanging server beside a healthy one and a local connection, for one provider.
    const P = process.env.PROVIDER, H = P === 'claude' ? 'Claude box' : 'Codex box', hung = P === 'claude' ? 'claude-box' : 'codex-box', OK = P === 'claude' ? 'Second box' : 'Helper box', LOCAL = 'This computer'
    // Codex isn't bundled for Linux, so the connection on this computer is a Claude one in both walks.
    const key = 'sk-ant-fictional-walk-not-a-real-key', of = (box) => (box === LOCAL ? 'claude' : box === 'Helper box' ? 'codex' : P), modelOf = (box) => (of(box) === 'claude' ? 'haiku' : '.')
    log('local connection', await page.evaluate(async ([provider, key]) => JSON.stringify(await window.api.runtime.addProviderConnection({ provider, kindId: `${provider}-api-key`, name: 'This computer', fields: { key } }).catch(() => window.api.runtime.addProviderConnection({ provider, name: 'This computer', key })).catch((e) => 'refused ' + e)).slice(0, 160), ['claude', key])); await wait(3000)
    const face = async () => (await words('[data-cy=model-picker-face]').catch(() => 'no face'))
    // Writes down every change of what the page says, by itself, every 40 ms.
    const record = () => page.evaluate(() => {
      const said = (window.walkSaid = []), from = performance.now(); let last = ''
      window.walkTimer = setInterval(() => {
        const at = (c) => document.querySelector(`[data-cy=${c}]`), text = (e) => (e?.innerText ?? '').replace(/\s+/g, ' ').trim()
        const t = text(document.querySelector('main')), send = at('send-prompt'), log = at('transcript'), said_ = text(log)
        const own = [...document.querySelectorAll('[data-cy=user-message]')], five = own.find((e) => /Kept words 5\./.test(e.innerText)), numbers = said_.match(/Answer \d+\./g) ?? []
        let box = log; while (box && !(box.scrollHeight > box.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement
        const why = [...document.querySelectorAll('.liveness-detail, .turn-error, [data-cy=session-error], [data-cy=pane-server-sign-in], [data-cy=pane-sign-in], [data-cy=composer-notice]')].map((e) => `${e.dataset.cy ?? e.className}: ${text(e)}`), sheet = at('start-as-agent')
        const now = JSON.stringify({ typed: (at('prompt-input')?.value ?? '').slice(0, 60), ...(why.length ? { why } : {}), ...(sheet ? { sheet: text(sheet).slice(0, 150) } : {}), face: text(at('model-picker-face')), blocked: text(at('send-blocked')), send: send ? !send.disabled : null, page: /Checking providers…/.test(t) ? 'Checking providers…' : '', conversation: log ? { head: t.slice(0, 110), away: /Disconnected\./.test(t), ...(/Checking…/.test(t) ? { checking: true } : {}), own: own.length, ownTwice: own.length - new Set(own.map((e) => e.innerText.trim())).size, answers: numbers.length, answersTwice: numbers.length - new Set(numbers).size, five: five ? Math.round(five.getBoundingClientRect().top) : null, below: box ? Math.round(box.scrollHeight - box.clientHeight - box.scrollTop) : null } : null })
        if (now !== last) said.push(Math.round(performance.now() - from) + 'ms ' + now); last = now
      }, 40)
    })
    const recorded = async (what) => { for (const line of await page.evaluate(() => { clearInterval(window.walkTimer); return window.walkSaid })) log('SAID', what, line) }
    const pick = async (box) => {
      if ((await face()).includes(box) && !/Checking/.test(await face())) return 'already'
      const opened = await press('[data-cy=model-picker-face]'); await wait(700); await press(`[data-cy=model-picker-choose-${of(box)}]`); await wait(500)
      log('PICKER', JSON.stringify(await page.locator('[data-cy=model-picker-connection]').allInnerTexts()).replace(/\\n/g, ' '))
      const there = await until(async () => page.evaluate((box) => { const l = [...document.querySelectorAll('[data-cy=model-picker-connection]')].find((e) => e.textContent.includes(box)); if (!l) return false; (l.querySelector('input') ?? l).click(); return true }, box), 100)
      const row = await until(async () => page.evaluate(([m, box]) => { const l = [...document.querySelectorAll('[data-cy=model-picker-connection]')].find((e) => e.textContent.includes(box)); if (!l?.querySelector('input')?.checked) return false; const r = [...document.querySelectorAll('[data-cy=model-picker-row]')].find((x) => new RegExp(m, 'i').test(x.dataset.model)); if (!r) return false; (r.querySelector('input') ?? r).click(); return true }, [modelOf(box), box]), 60)
      await wait(400); return `${opened} listed ${there} models ${row} took ${await press('[data-cy=model-picker-take]')}`
    }
    const begin = async (name, box, text, mode = 'choose-ask') => {
      const before = new Set(await ids()), from = Date.now()
      await press('[data-cy=new-conversation]')
      const shown = await until(async () => (await page.locator('[data-cy=model-picker-face]').count()) > 0, 240), picked = await pick(box); await wait(600)
      if (!(await face()).includes(box)) { log('BEGIN', name, 'WRONG CONNECTION', picked, await face()); await shot(`${name}-wrong`); await page.keyboard.press('Escape'); await wait(300); return false }
      await page.locator('[data-cy=prompt-input]').first().fill(text, { timeout: 5000 }).catch(() => {}); await press(`[data-cy=${mode}]`); await wait(300)
      if (await page.locator('[data-cy=server-folder]').count()) await page.locator('[data-cy=server-folder]').first().fill('/home/walk/w')
      const free = await until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled()), 60), sent = await press('[data-cy=send-prompt]')
      const row = await until(async () => (conv[name] = (await ids()).find((id) => !before.has(id))) !== undefined, 40)
      const answered = row.startsWith('not') ? 'no' : await until(async () => /Answer \d+\.|Shall I fix it|look at the result|release-notes\.md|old branches are gone/.test(await words('main')), 40)
      log('BEGIN', name, 'on', box, '| page', shown, '|', picked, '| send free', free, sent, '| row', row, '| answer', answered, '| whole', ((Date.now() - from) / 1000).toFixed(1) + 's', '|', (await main()).slice(0, 260)); return !row.startsWith('not')
    }
    const again = async (what, between = () => {}) => {
      const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's'); between(); mark = Date.now(); ({ app, page } = await open()); await record(); log('OPENED AGAIN', what)
    }
    const UPDATE = /update|dropped|given|network|stuck|frozen|idle|many|early|together|busy|older|folder|rules|address|reason|recorded|asks|refused|gone|gone2|lost|kept|question|behind|drawings|seen|red|closed|times|night|press|calm|limit|handover|stuck|workday|lostthere|asking|shown|pressed|arrives|menu|savedpage|panel|links|pdf|phone|tasks|row|names|resting|detached|waits|calls|stops/.test(process.env.PART ?? '')
    if (/^(together|reason)$/.test(process.env.PART ?? '')) await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto')
    if (/^(given|recorded)$/.test(process.env.PART ?? '')) await begin('G-1', process.env.PART === 'recorded' && process.env.QUEUE === '2' ? H : 'Helper box', 'The giver: hello.')
    if (process.env.PART === 'dropped') await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto')
    if (!UPDATE) { await begin('OK-1', OK, 'Healthy one: hello.'); await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto') }
    await begin('H-1', H, 'Kept words 1.')
    for (let i = 2; i <= (UPDATE ? 2 : 9); i++) { await say('H-1', `Kept words ${i}.`); await until(async () => (await words('main')).split(/Answer \d+\./).length > i, 30) }
    await see('H-1', 'before', true)
    const freeze = () => log('HIT', sh('hit', 'program', hung)), thaw = () => log('HEAL', sh('heal', 'program', hung))
    // Closing on the page for a new conversation, with no conversation to come back to.
    const onThePage = async () => { await press('[data-cy=new-conversation]'); await wait(800); await page.evaluate(() => localStorage.removeItem('brocrew.lastConversation')) }
    const ready = async () => /box/.test(await face()) && !/Checking/.test(await face()) && !/didn't answer|aborted/.test(await main())
    const shown = async () => { const t = await words('[data-cy=transcript]'); return /Kept words 9/.test(t) && /Answer \d+\./.test(t) }
    const PART = process.env.PART
    const end = async () => { log('THE END'); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); process.exit(0) }
    const both_ = async (what, seconds) => { await wait(seconds * 1000); await recorded(what); await shot(what.replaceAll(' ', '-')); log('SEEN', what, '|', await main()) }
    if (PART === 'dropped') {
      // The open connection goes silent, as after a change of network; a start there, Cancel, and a local start.
      const starting = async () => /Starting…/.test(await words('main')), begun = async (box, words_) => { await press('[data-cy=new-conversation]'); await until(async () => (await page.locator('[data-cy=model-picker-face]').count()) > 0, 60); const took = await pick(box); await wait(500); await page.locator('[data-cy=prompt-input]').first().fill(words_, { timeout: 5000 }).catch(() => log('NO WORDS TAKEN')); await press('[data-cy=choose-ask]'); await wait(300); if (await page.locator('[data-cy=server-folder]').count()) await page.locator('[data-cy=server-folder]').first().fill('/home/walk/w'); return `${took} ${await face()} ${await press('[data-cy=send-prompt]')}` }
      await press('[data-cy=new-conversation]'); await wait(3000); log('DROPPED', sh('hit', 'network', hung)); log('START THERE', await begun(H, 'Silent one: hello.')); const from = Date.now(); await wait(6000); log('AFTER 6 s', await main()); await shot('dropped-starting')
      log('CANCEL', await cancel()); log('THE PAGE IS FREE', await until(async () => !(await starting()), 120), 'after Cancel,', ((Date.now() - from) / 1000).toFixed(1) + 's after the start |', await main()); await shot('dropped-after-cancel')
      const again_ = Date.now(), before = new Set(await ids()); log('START BESIDE', await begun(OK, 'Beside it: hello.')); log('ANSWERED BESIDE', await until(async () => /Answer \d+\./.test(await words('main')) && (await ids()).some((id) => !before.has(id)), 60), 'whole', ((Date.now() - again_) / 1000).toFixed(1) + 's'); await shot('dropped-beside')
      const third = Date.now(), had = new Set(await ids()); log('A LOCAL START', await begun(LOCAL, 'Local beside it: hello.')); log('ANSWERED LOCALLY', await until(async () => /Answer \d+\./.test(await words('main')) && (await ids()).some((id) => !had.has(id)), 60), 'whole', ((Date.now() - third) / 1000).toFixed(1) + 's')
      log('BACK', sh('heal', 'network', hung)); await wait(5000); log('START THERE AGAIN', await begun(H, 'Back again: hello.')); log('ANSWERED THERE', await until(async () => /Answer \d+\./.test(await words('main')), 60), '|', (await main()).slice(0, 160)); await end()
    }
    if (PART === 'together') {
      // The sign-in changes together: which boxes a conversation shows, how many, where, and what becomes of its messages. No button that opens a browser is pressed.
      const { writeFileSync, rmSync } = await import('node:fs')
      const seen = async (what, name = 'H-1', shoot = false) => {
        await go(name); await wait(500)
        const state = await page.evaluate(() => {
          const vis = (e) => e.getClientRects().length > 0, txt = (e) => e.innerText.replace(/\s+/g, ' ').trim().slice(0, 230), at = (e) => { const b = e.getBoundingClientRect(); return `${Math.round(b.left)}-${Math.round(b.right)}` }
          const boxes = [...document.querySelectorAll('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in], [data-cy=sign-in-superseded], [data-cy=credential-notice]')].filter(vis).map((e) => `${e.dataset.cy} @${at(e)}: ${txt(e)}`), box = document.querySelector('.composer')
          const all = document.querySelector('[data-cy=transcript]')?.innerText ?? ''
          return { boxes, field: box ? at(box) : 'none', notice: [...document.querySelectorAll('[data-cy=composer-notice], [data-cy=session-error], .turn-error')].filter(vis).map(txt), turnFailed: (all.match(/turn failed/g) ?? []).length, login: (all.match(/run \/login/g) ?? []).length, queued: (all.match(/not sent|Queued|goes before/g) ?? []).length, tail: all.replace(/\s+/g, ' ').slice(-260) }
        })
        log(what, name, '| boxes', state.boxes.length, JSON.stringify(state.boxes), '| field', state.field, '| notice', JSON.stringify(state.notice), '| turn failed', state.turnFailed, '| /login', state.login, '| waiting', state.queued, '|', state.tail); if (shoot) await shot(`together-${what.replace(/[^a-z0-9]+/gi, '-')}-${name}`)
      }
      const over = async (what, times, name) => { let t0 = Date.now(); for (const t of times) { await wait(Math.max(0, t0 + t * 1000 - Date.now())); await seen(`${what} ${t} s`, name, t === times.at(-1)) } }
      const arrived = (text) => log('ARRIVED THERE', text, sh('turns', hung).split('\n').filter((l) => l.slice(l.lastIndexOf('",')).includes(text) || new RegExp(`\\["${text}`).test(l)).length, 'times')
      const inBox = async () => page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=pane-server-sign-in] button')].find((e) => e.innerText.trim() === 'Check again'); b?.click(); return b ? 'pressed' : 'no such button' })
      if (process.env.QUEUE === '2') {
        // A message already waits behind a running turn when the server is signed out.
        await say('H-1', 'Together 2, a slow 40 one.'); await wait(3000); await say('H-1', 'Together 3.'); await seen('C one waits')
        log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)); await over('C signed out while one waits', [5, 45, 75], 'H-1')
        await say('H-1', 'Together 4.'); await over('C sent meanwhile', [3, 12], 'H-1'); log('SIGNED IN', sh('signin', hung)); log('CHECK AGAIN', await inBox()); await over('D checked signed in', [3], 'H-1')
        await say('H-1', 'Together 5.'); await over('D sent', [8, 25], 'H-1'); for (const n of [3, 4, 5]) arrived(`Together ${n}.`); await end()
      }
      if (process.env.QUEUE === '1') {
        // Leaving a refused conversation and coming back; then a message that already waits when the server is signed out.
        await again('signed out while closed', () => { log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)) }); await wait(3000)
        await say('H-1', 'Together 1.'); await over('A sent', [3], 'H-1'); await go('L-1'); await wait(2500); await over('B come back', [0, 1, 3, 8, 15], 'H-1')
        await press('[data-cy=new-conversation]'); await wait(2000); await over('B come back from the start page', [1, 6], 'H-1')
        log('SIGNED IN', sh('signin', hung)); await inBox(); await wait(3000); await say('H-1', 'Together 2, a slow 40 one.'); await wait(3000); await say('H-1', 'Together 3.'); await seen('C one waits')
        log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)); await over('C signed out while one waits', [5, 45, 75], 'H-1')
        await say('H-1', 'Together 4.'); await over('C sent meanwhile', [3, 12], 'H-1'); log('SIGNED IN', sh('signin', hung)); log('CHECK AGAIN', await inBox()); await over('D checked signed in', [3], 'H-1')
        await say('H-1', 'Together 5.'); await over('D sent', [8, 25], 'H-1'); for (const n of [1, 3, 4, 5]) arrived(`Together ${n}.`); log('TURNS', sh('turns', hung).slice(-1500)); await end()
      }
      await again('signed out while closed', () => { log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)) }); await wait(3000); await go('H-1'); await over('1 before sending', [1, 6], 'H-1')
      await say('H-1', 'Together 1.'); await over('1 sent', [2, 8, 16], 'H-1')
      await say('H-1', 'Together 2.'); await say('H-1', 'Together 3.'); await over('2 two more', [3, 12], 'H-1')
      log('CHECK AGAIN WHILE SIGNED OUT', await inBox()); await over('2 checked signed out', [2, 10], 'H-1')
      log('SIGNED IN', sh('signin', hung)); log('CHECK AGAIN', await inBox()); await over('3 checked signed in', [2, 10], 'H-1')
      await say('H-1', 'Together 4.'); await over('3 sent', [6, 20], 'H-1'); for (const n of [1, 2, 3, 4]) arrived(`Together ${n}.`)
      log('MODEL', sh('model', hung, 'off')); await say('H-1', 'Together 5.'); await over('4 no way to the model', [5, 30, 90], 'H-1'); log('MODEL', sh('model', hung, 'on')); await over('4 back', [15, 60], 'H-1'); await say('H-1', 'Together 6.'); await over('4 sent after', [10, 45], 'H-1'); arrived('Together 5.'); arrived('Together 6.')
      writeFileSync('/tmp/walk-refuse', ''); await again('both refused', () => { log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)) }); await wait(3000)
      await say('L-1', 'Local 1.'); await say('H-1', 'Together 7.'); await wait(9000); for (const t of [1, 2]) { await seen(`5 look ${t}`, 'L-1', t === 2); await seen(`5 look ${t}`, 'H-1', t === 2); await wait(6000) }
      rmSync('/tmp/walk-refuse'); await end()
    }
    if (PART === 'address') {
      // A server gets a new address: once it was added by a name from ssh's settings, once by its address.
      const free = async () => until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled()), 150)
      let old = ''; sh('asks')
      const rowOf = async (box) => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(700); const name = box === hung ? H : 'By address'; await page.evaluate((n) => { const e = [...document.querySelectorAll('[data-cy=provider-connection]')].find((x) => x.textContent.includes(n)); e?.querySelector('[data-cy=server-check]')?.click() }, name); await wait(6000); await shot(`address-row-${name.replace(' ', '-')}`); return page.evaluate((n) => [...document.querySelectorAll('[data-cy=provider-connection]')].find((x) => x.textContent.includes(n))?.innerText.replace(/\s+/g, ' ').slice(0, 420), name) }
      const moved = async (name, box, text, fix) => {
        await go(name); log('OLD ADDRESS', sh('address', box)); log('MOVED', sh('move', box)); await wait(70000); log('WITHOUT THE NEW ADDRESS', name, (await main()).slice(0, 200)); await page.locator('[data-cy=prompt-input]').first().fill(text); log('SEND', await page.locator('[data-cy=send-prompt]').first().isDisabled() ? 'off' : 'on'); await shot(`address-${name}-lost`)
        log('SETTINGS CHANGED', fix()); await wait(40000); log('BEFORE SSH WAS RUN ONCE', name, (await main()).slice(0, 200)); log('ROW', await rowOf(box)); await go(name); log('SSH ONCE', sh('once', name === 'H-1' ? box : `walk@${old}`)); const from = Date.now(); log('SEND IS FREE AFTER', await free()); await say(name, text); await wait(8000); log('CARRIES ON', name, ((Date.now() - from) / 1000).toFixed(0) + 's', (await words('[data-cy=transcript]')).slice(-420)); await shot(`address-${name}-back`)
      }
      await moved('H-1', hung, 'After the move, by name.', () => sh('byname', hung))
      old = sh('address', 'helper-box'); sh('anykey')
      const added = await page.evaluate((c) => window.api.runtime.addServerConnection(c), { provider: P, name: 'By address', host: `walk@${old}` }); log('ADDED BY ITS ADDRESS', added.host ?? added.sshHost ?? JSON.stringify(added).slice(0, 200)); await wait(3000)
      const ready_ = async () => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(700); return page.evaluate(() => [...document.querySelectorAll('[data-cy=provider-connection]')].find((e) => e.textContent.includes('By address'))?.textContent.replace(/\s+/g, ' ').slice(0, 120)) }
      log('READY', await until(async () => /Ready/.test((await ready_()) ?? ''), 120), await ready_())
      await begin('A-1', 'By address', 'Address one: hello.'); await moved('A-1', 'helper-box', 'After the move, by address.', () => sh('byaddress', 'helper-box', old))
      for (const n of ['H-1', 'A-1']) { await go(n); await wait(700); log(n, 'turn failed', ((await words('[data-cy=transcript]')).match(/turn failed/g) ?? []).length) }
      await end()
    }
    if (PART === 'reason') {
      // Why a message didn't go, after leaving its conversation and coming back: nobody signed in on the server, signed in meanwhile, and the server out of reach.
      const look = async (what, shoot = true) => {
        const state = await page.evaluate(() => {
          const vis = (e) => e.getClientRects().length > 0, txt = (e) => e.innerText.replace(/\s+/g, ' ').trim().slice(0, 260), all = (c) => [...document.querySelectorAll(c)].filter(vis).map(txt), t = document.querySelector('[data-cy=transcript]')?.innerText ?? ''
          return { typed: document.querySelector('[data-cy=prompt-input]')?.value, boxes: all('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in]'), red: all('[data-cy=session-error], .turn-error'), notice: all('[data-cy=composer-notice]'), login: (t.match(/run \/login/g) ?? []).length, tail: t.replace(/\s+/g, ' ').slice(-200) }
        })
        log(what, JSON.stringify(state)); if (shoot) await shot('reason-' + what.replace(/[^a-z0-9]+/gi, '-'))
      }
      const back = async (what, seconds, leave = 'L-1') => {
        await record(); const from = Date.now(); await press(`[data-cy="open-session-${conv['H-1']}"]`); await wait(350); await look(`${what} at once`); await wait(Math.max(0, from + seconds * 1000 - Date.now())); await recorded(what); await look(`${what} after ${seconds} s`)
      }
      const settings = async () => { await press('[data-cy=rail-settings]'); await wait(2500) }
      await again('signed out while closed', () => { log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)) }); await recorded('opening'); await wait(3000)
      await say('H-1', 'Reason 1.'); await wait(8000); await look('sent')
      if (process.env.QUEUE === '3') {
        // Only the server out of reach: what stands there, and what Check again says once it is back, signed out and signed in.
        const checkAgain = async (what, seconds = 9) => { await record(); log('CHECK AGAIN', await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => /^Check again$/.test(e.innerText.trim()) && e.getClientRects().length > 0); b?.click(); return b ? 'pressed' : 'no such button' })); await wait(1000); await shot('reason-' + what.replace(/[^a-z0-9]+/gi, '-') + '-1-s'); await wait(seconds * 1000 - 1000); await recorded(what); await look(what) }
        // The link drops while the refusal is the last thing in the open conversation.
        await record(); log('DOOR', sh('door', hung, 'shut')); await wait(5000); await look('4 link dropped, 5 s'); await wait(40000); await recorded('4 link dropped'); await look('4 link dropped, 45 s'); await checkAgain('4 link dropped, checked', 15); log('DOOR', sh('door', hung, 'open')); await wait(40000); await look('4 link back, left alone')
        await go('L-1'); await wait(1500); log('NETWORK', sh('hit', 'network', hung)); await back('3 network cut', 80); await checkAgain('3 checked while cut', 40); log('NETWORK', sh('heal', 'network', hung)); await wait(20000); await look('3 network back, left alone'); await checkAgain('3 network back, checked')
        await go('L-1'); await wait(1500); log('DOOR', sh('door', hung, 'shut')); await back('3 refused at once', 15); log('DOOR', sh('door', hung, 'open')); log('SIGNED IN', sh('signin', hung)); await wait(3000); await look('3 door open, signed in, left alone'); await checkAgain('3 door open, signed in, checked')
        const typed = await page.locator('[data-cy=prompt-input]').first().inputValue(); log('SEND', JSON.stringify(typed), typed ? await press('[data-cy=send-prompt]') : 'nothing in the box'); if (!typed) await say('H-1', 'Reason 3.'); await wait(P === 'codex' ? 14000 : 8000); await look('3 answered'); await end()
      }
      // 1: still signed out
      await go('L-1'); await wait(2500); await back('1 come back', 12); await settings(); await back('1 come back from Settings', 12)
      if (!(await page.locator('[data-cy=prompt-input]').first().inputValue())) { log('NOTHING LEFT IN THE BOX', 'the next cases send a message of their own'); await say('H-1', 'Reason 2.'); await wait(8000); await look('sent again') }
      // 3: out of reach on coming back, silently and with a refusal at once
      await go('L-1'); await wait(1500); log('NETWORK', sh('hit', 'network', hung)); await back('3 network cut', 80); log('NETWORK', sh('heal', 'network', hung)); await wait(35000); await look('3 network back')
      await go('L-1'); await wait(1500); log('DOOR', sh('door', hung, 'shut')); await back('3 refused at once', 15); log('DOOR', sh('door', hung, 'open')); await wait(35000); await look('3 door open')
      // 2: signed in meanwhile
      await go('L-1'); await wait(1500); log('SIGNED IN', sh('signin', hung)); await back('2 signed in meanwhile', 12)
      const typed = await page.locator('[data-cy=prompt-input]').first().inputValue(); log('SEND', JSON.stringify(typed), typed ? await press('[data-cy=send-prompt]') : 'nothing in the box'); if (!typed) await say('H-1', 'Reason 3.'); await wait(P === 'codex' ? 14000 : 8000); await look('2 answered')
      await end()
    }
    if (PART === 'asks') {
      // A permission waits on the server while its link is lost, BroCrew is quit, or the server's program is started again.
      const ALLOW = '[data-cy=permission-allow]', ask = (n) => `${P === 'codex' ? 'RUN!' : 'RUN'} touch walk-note-${n}.txt THEN once.`
      const cards = async () => JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=permission-card], [data-cy=permission-answered]')].map((e) => `${e.dataset.cy.slice(11)}: ${e.innerText.replace(/\s+/g, ' ').trim().slice(0, 170)}`).slice(-2)))
      const openNow = () => page.locator(ALLOW).count()
      const look = async (when) => { await press('[data-cy=rail-waiting]'); await wait(900); log(when, 'WAITING ON YOU', (await words('main')).slice(0, 420)); await shot(`asks-${when}-waiting`); await go('R-1'); await wait(900); log(when, 'CARDS', await cards(), '| open', await openNow(), '|', (await main()).slice(0, 130), '…', (await main()).slice(-330)); await shot(`asks-${when}-conversation`) }
      const asked = async (n) => { await say('R-1', ask(n)); log('ASKS', n, await until(async () => (await openNow()) > 0, 40)); await wait(700) }
      const approve = async (n) => { await go('R-1'); log('APPROVE', n, await press(ALLOW)); await wait(9000); log('MADE', n, sh('file', hung)); await look(`${n}-approved`) }
      const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }
      const { execFileSync: run_ } = await import('node:child_process')
      const badge = async (when) => log(when, 'NUMBER', await page.evaluate(() => document.querySelector('[data-cy=rail-waiting]')?.innerText.replace(/\s+/g, ' ')), '| on the dock', await app.evaluate(({ app }) => app.getBadgeCount()).catch((e) => String(e).slice(0, 60)))
      const seen = async (when) => { await badge(when); await look(when) }
      const reopen = async (dir) => { if (dir) appDir = join(here, dir); mark = Date.now(); ({ app, page } = await open()) }
      const later = (n, s) => `${ask(n)} AFTER ${s} seconds.`
      const deny = async (n) => { await go('R-1'); log('DENY', n, await press('[data-cy=permission-deny]')); await wait(6000); log('MADE', n, sh('file', hung)); await look(`${n}-denied`) }
      await begin('R-1', H, 'Asking one: hello.')
      if (process.env.QUEUE === '3') {
        // The released version asks and is quit; the new one opens while the released server program still runs the turn.
        await asked('update'); await quit(); await reopen('apps/desktop'); await wait(8000); await seen('update'); log('MADE', sh('file', hung)); await say('R-1', ask('afterupdate')); log('ASKS', 'afterupdate', await until(async () => (await openNow()) > 0, 60)); await quit(); await reopen(); await wait(5000); await seen('afterupdate'); await approve('afterupdate'); await end()
      }
      if (process.env.QUEUE === '1') {
        await asked('quit'); await quit(); await reopen(); await wait(2500); await seen('quit'); await approve('quit')
        // First asked while BroCrew is closed.
        await say('R-1', later('night', 25)); await wait(2500); await quit(); log('CLOSED'); await new Promise((r) => setTimeout(r, 35000)); await reopen(); await wait(4000); await seen('night'); await approve('night')
        await say('R-1', later('nightno', 15)); await wait(2500); await quit(); await new Promise((r) => setTimeout(r, 25000)); await reopen(); await wait(4000); await deny('nightno')
        await asked('shut'); await quit(); log('DOOR', sh('door', hung, 'shut')); await reopen(); await wait(6000); await seen('shut-away'); log('TAKE IT OVER', await press('[data-cy=permission-take-it-over]')); await wait(2500); await look('shut-taken'); log('DOOR', sh('door', hung, 'open')); log('OPEN BY ITSELF', await until(async () => (await openNow()) > 0, 75)); await seen('shut-back'); await approve('shut'); await end()
      }
      // The computer sleeps: BroCrew and its links stand still and nothing reaches the server; the agent asks meanwhile.
      const tree = () => { const all = run_('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)); const found = [app.process().pid]; for (let i = 0; i < found.length; i++) for (const [pid, parent] of all) if (parent === found[i]) found.push(pid); return found }
      await say('R-1', later('sleep', 20)); await wait(2500); const asleep = tree(); for (const pid of asleep) process.kill(pid, 'SIGSTOP'); sh('hit', 'network', hung); log('ASLEEP', asleep.length, 'programs'); await new Promise((r) => setTimeout(r, 150000)); sh('heal', 'network', hung); for (const pid of asleep) try { process.kill(pid, 'SIGCONT') } catch {}
      const woke = Date.now(); log('AWAKE'); log('CARD THERE', await until(async () => (await openNow()) > 0, 120), ((Date.now() - woke) / 1000).toFixed(0) + 's'); await seen('sleep'); await wait(4000); await seen('sleep-5s'); await approve('sleep')
      // Pressed as the link is lost: the server has the answer, its word never comes back.
      if (process.env.QUEUE === '2') { await asked('moment'); log('SLOW', sh('slow', hung, '6000')); await wait(500); await go('R-1'); log('APPROVE', await press(ALLOW)); log('RAN THERE', await until(async () => /note-moment/.test(sh('file', hung)), 30)); log('NETWORK', sh('hit', 'network', hung)); log('GONE AFTER', await until(async () => /Disconnected/.test(await main()), 100)); await look('moment-away'); sh('slow', hung, '0'); sh('heal', 'network', hung); log('MET AGAIN', await until(async () => !/Disconnected/.test(await main()), 75)); await wait(4000); await seen('moment-back') }
      // Stop pressed while away wins.
      await asked('stop'); await seen('fresh'); await wait(4000); await seen('fresh-5s'); sh('hit', 'network', hung); log('GONE AFTER', await until(async () => /Disconnected/.test(await main()), 100)); await stop('R-1'); await look('stop-away'); sh('heal', 'network', hung); log('MET AGAIN', await until(async () => !/Disconnected/.test(await main()), 75)); await wait(5000); await seen('stop-back'); await say('R-1', ask('afterstop')); log('ASKS', 'afterstop', await until(async () => (await openNow()) > 0, 40)); await approve('afterstop'); log('MADE', sh('file', hung))
      await end()
    }
    if (PART === 'refused') {
      // The provider refuses the made-up key kept on the server: how often one conversation says so, for each message.
      const LINE = /sign-in was rejected|(sign-in|key) was refused|refused (the|your|this) (sign-in|key|API key)|Incorrect API key|401/gi
      const count = async (name, when) => {
        await go(name); await wait(700); const over = await until(async () => !/ Active /.test((await main()).slice(0, 120)), 260); if (over !== '0.0s') log(when, name, 'TURN OVER AFTER', over); await wait(1500)
        const rows = await page.evaluate(() => { const t = document.querySelector('[data-cy=transcript]'); return (t?.innerText ?? '').split('\n').map((l) => l.trim()).filter(Boolean) })
        const from = rows.findLastIndex((l) => /^Refused (by mistake )?\d\./.test(l)), since = rows.slice(Math.max(0, from))
        const same = {}; for (const l of since) if (l.length > 25) same[l.slice(0, 160)] = (same[l.slice(0, 160)] ?? 0) + 1
        log(when, name, '| lines that name the refusal: since this message', since.filter((l) => l.match(LINE)).length, 'in all', rows.filter((l) => l.match(LINE)).length, '| turn failed since', since.filter((l) => /turn failed/.test(l)).length, '| repeated', JSON.stringify(Object.entries(same).filter(([, n]) => n > 1)))
        log(when, name, 'SAYS', JSON.stringify(since).slice(0, 1500)); log(when, name, 'PAGE', (await main()).slice(0, 220), '| boxes', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in], [data-cy=composer-notice], [data-cy=session-error], .turn-error')].filter((e) => e.getClientRects().length).map((e) => `${e.dataset.cy ?? e.className}: ${e.innerText.replace(/\s+/g, ' ').slice(0, 200)}`)))); await shot(`refused-${when.replace(/ /g, '-')}-${name}`)
      }
      const settings = async (when) => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(1500); log(when, 'SETTINGS', (await rows(P)).filter((x) => x.includes(H)).join(' | ').slice(0, 400), '| buttons', JSON.stringify(await page.evaluate((box) => { const r = [...document.querySelectorAll('[data-cy=provider-connection]')].find((e) => e.textContent.includes(box)); return [...(r?.querySelectorAll('button, code') ?? [])].map((b) => b.innerText.trim()).filter(Boolean) }, H))); await shot(`refused-${when.replace(/ /g, '-')}-settings`) }
      const box = () => page.evaluate(() => { const e = [...document.querySelectorAll('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in]')].find((x) => x.getClientRects().length); return e ? e.innerText.replace(/\s+/g, ' ').slice(0, 300) : 'no box' })
      const where = () => page.evaluate(() => { const e = document.activeElement; return `${e?.tagName} ${e?.innerText?.trim().slice(0, 30) ?? ''} ${e?.dataset?.cy ?? ''}${e?.closest('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in]') ? ' in the box' : ''}` })
      const checkInBox = () => page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=pane-server-sign-in] button, [data-cy=pane-sign-in] button')].find((e) => e.innerText.trim() === 'Check again' && e.offsetParent); b?.click(); return b ? 'pressed' : 'no such button' })
      const byKeyboard = async () => {
      await go('H-1'); log('THE BOX STANDS THERE AFTER', await until(async () => (await box()) !== 'no box', 30)); await page.locator('[data-cy=prompt-input]').first().focus().catch(() => {}); let tabs = 0; const stops = []; for (const key of ['Shift+Tab', 'Tab']) { await page.locator('[data-cy=prompt-input]').first().focus().catch(() => {}); for (tabs = 1; tabs <= 25; tabs++) { await page.keyboard.press(key); await wait(60); stops.push(await where()); if (/Check again.*in the box/.test(stops.at(-1))) break } if (tabs <= 25) { log('KEYBOARD', key, tabs, 'times, on', await where()); break } }
      if (tabs <= 25) { await page.keyboard.press('Enter'); await wait(600); log('AFTER ENTER', await where(), '|', await box()); await wait(12000); log('ONCE CHECKED', await where(), '|', await box()); await shot('refused-keyboard') } else log('KEYBOARD', 'never on Check again', JSON.stringify(stops).slice(0, 1500), '| box', await box())
      }
      log('REFUSED FROM NOW ON', sh('refuse', hung, 'on'))
      if (process.env.QUEUE === '2') {
        // Only the first refused message of a new conversation, and when its box is there.
        await begin('N-1', H, 'Refused 1.'); log('TURN OVER', await until(async () => !/ Active /.test((await main()).slice(0, 120)), 120)); log('THE BOX STANDS THERE', await until(async () => (await box()) !== 'no box', 60), await box()); await count('N-1', 'new, message 1'); await end()
      }
      if (process.env.QUEUE === '1') {
        // Short: a new conversation begun while the server still reads Ready, then an open one, two messages each; the settings and the keyboard.
        await begin('N-1', H, 'Refused 1.'); await wait(20000); await count('N-1', 'new, message 1'); await say('N-1', 'Refused 2.'); await wait(25000); await count('N-1', 'new, message 2')
        for (const n of [3, 4]) { await say('H-1', `Refused ${n}.`); await wait(25000); await count('H-1', `open, message ${n}`) }
        await settings('refused'); await byKeyboard(); await go('N-1'); await wait(3000); log('BOX IN THE NEW ONE', await box()); await end()
      }
      for (const n of [1, 2]) { await say('H-1', `Refused ${n}.`); await wait(30000); await count('H-1', `message ${n}`); log('THE STAND-IN REFUSED', sh('refusals', hung)) }
      await begin('N-1', H, 'Refused 3.'); await wait(8000); await count('N-1', 'message 3'); await say('N-1', 'Refused 4.'); await wait(30000); await count('N-1', 'message 4')
      await settings('refused')
      await byKeyboard()
      // A refusal by mistake: the same key is taken again without anybody signing in, then refused once more in two conversations at about the same time.
      log('TAKEN AGAIN', sh('refuse', hung, 'off')); await say('H-1', 'Refused by mistake 4.'); await wait(25000); await count('H-1', 'same key taken again'); log('BOX', await box()); await settings('same key taken again')
      log('REFUSED AGAIN', sh('refuse', hung, 'on')); await say('H-1', 'Refused 4.'); await say('N-1', 'Refused 4.'); await wait(30000); await settings('two refused together'); await count('H-1', 'two together'); await count('N-1', 'two together')
      // Another made-up key is saved there, which is taken.
      log('NEW KEY', sh('newkey', hung)); await go('H-1'); log('BOX', await box(), '| CHECK AGAIN', await checkInBox(), '| gone', await until(async () => (await box()) === 'no box', 60)); await shot('refused-new-key'); await settings('new key')
      await say('H-1', 'Refused 5.'); await wait(25000); await count('H-1', 'message 5 new key'); await begin('N-2', H, 'Refused 6.'); await wait(6000); await count('N-2', 'message 6 new key')
      await wait(320000); await say('H-1', 'Refused 7.'); await wait(25000); await count('H-1', 'message 7 after idle'); await settings('at the end')
      await again('refused'); await wait(6000); await count('H-1', 'opened again'); await count('N-1', 'opened again'); await end()
    }
    if (PART === 'red') {
      // What the conversation says after an update or a quit with agents at work, after a network loss, after a stop while the network goes, and when the server really lost the work.
      const quit = async () => Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]), head = async () => (await words('main')).slice(0, 230), slow = (n, s) => say(n, `Work on this, a slow ${s} one.`)
      const lines = async (when, name) => { await go(name); await wait(1200); log('LINES', when, name, JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=transcript] *')].filter((e) => e.children.length === 0 || /notice/.test(String(e.className))).map((e) => e.innerText?.replace(/\s+/g, ' ').trim()).filter((t) => t && /stream failed|interrupted|turn failed|turn interrupted|unexpectedly|carry on|no longer|lost/i.test(t)).filter((t, i, all) => all.indexOf(t) === i))), '| above the box', JSON.stringify(await page.locator('[data-cy=session-error]').allInnerTexts()), '| head', (await head()).slice(0, 90), '| end', (await words('[data-cy=transcript]')).slice(-240)); await shot(`red-${when.replace(/ /g, '-')}-${name}`) }
      const met = (s) => until(async () => !/Disconnected\.|Checking…/.test(await head()), s), answers = (n, s) => until(async () => { const t = (await words('[data-cy=transcript]')).split('a slow').at(-1); return /Answer \d+\./.test(t) }, s)
      const reopen = async (when, dir) => { await quit(); if (dir) appDir = join(here, dir); mark = Date.now(); ({ app, page } = await open()); await wait(6000); log('OPENED', when, appDir.replace(here, ''), 'server', sh('version', hung)) }
      if (process.env.QUEUE === '2') {
        const busy = async (n, s) => { await begin(n, H, `${n}: hello.`, 'choose-auto'); await wait(6000); await slow(n, s); log('AT WORK', n, await until(async () => /working|Active/.test((await main()).slice(0, 200)) && !(await page.locator('[data-cy=prompt-input]').first().inputValue()), 20)) }
        await busy('Q-1', 60); await busy('Q-2', 60); await wait(1500); await reopen('the same version'); await go('Q-1'); log('MET', await met(90)); await lines('quit at once', 'Q-1'); log('ENDS', await answers('Q-1', 90)); for (const n of ['Q-1', 'Q-2']) await lines('quit', n)
        // Ended by a person as the link to its server breaks.
        await busy('E-1', 200); log('NETWORK GOES', sh('hit', 'network', hung)); await wait(1500); const from = Date.now(), ended = page.evaluate((id) => window.api.runtime.close({ sessionId: id }).then(() => 'closed', (e) => 'refused ' + e), conv['E-1']); await wait(700); try { execFileSync('pkill', ['-x', 'ssh']) } catch {} log('LINK BROKEN WHILE IT ENDS'); log('ENDED', await ended, ((Date.now() - from) / 1000).toFixed(1) + 's'); await wait(2500); await lines('ended by a person', 'E-1'); await end()
      }
      await begin('W-1', H, 'Working one: hello.', 'choose-auto'); await begin('W-2', H, 'Second one: hello.', 'choose-auto')
      if (process.env.QUEUE === '1') { await slow('W-1', 45); await slow('W-2', 45); await wait(1500); await reopen('from the older version', 'apps/desktop'); await go('W-1'); log('MET', await met(90)); await lines('update-old at once', 'W-1'); log('ENDS', await answers('W-1', 120)); for (const n of ['W-1', 'W-2', 'H-1']) await lines('update-old', n) }
      await begin('U-1', H, 'Updated one: hello.', 'choose-auto'); await begin('U-2', H, 'Updated two: hello.', 'choose-auto'); await slow('U-1', 45); await slow('U-2', 45); await wait(1500); await reopen('the next version', 'apps/desktop-next'); await go('U-1'); log('MET', await met(90)); log('ENDS', await answers('U-1', 120)); await go('U-2'); await answers('U-2', 60); for (const n of ['U-1', 'U-2', 'H-1']) await lines('update', n)
      await begin('Q-1', H, 'Quit one: hello.', 'choose-auto'); await slow('Q-1', 45); await wait(1500); await reopen('the same version'); await go('Q-1'); log('MET', await met(90)); log('ENDS', await answers('Q-1', 120)); await lines('quit', 'Q-1')
      await begin('N-1', H, 'Network one: hello.', 'choose-auto'); await begin('N-2', H, 'Network two: hello.', 'choose-auto'); await slow('N-1', 100); await slow('N-2', 200); await wait(1500); log('NETWORK GOES', sh('hit', 'network', hung)); log('NOTICED', await until(async () => /Disconnected\./.test(await head()), 150)); await lines('network away', 'N-1'); log('NETWORK BACK', sh('heal', 'network', hung)); log('MET', await met(90)); log('ENDS', await answers('N-1', 150)); await lines('network back', 'N-1')
      // A person ends a conversation just as the server goes.
      await go('N-2'); log('MENU', await press('[data-cy=session-menu]')); await wait(500); log('ENTRIES', await page.evaluate(() => [...document.querySelectorAll('[role=menuitem], [role=menu] button')].map((e) => `${e.dataset.cy ?? ''}:${e.innerText.trim()}`).join(' / '))); await page.keyboard.press('Escape')
      const asked = Date.now(); void page.evaluate((id) => window.api.runtime.close({ sessionId: id }).catch(() => {}), conv['N-2']); sh('heal', 'ended', hung); log('CLOSED AS THE SERVER GOES', ((Date.now() - asked) / 1000).toFixed(1)); await wait(9000); await lines('closed', 'N-2')
      await begin('L-1', H, 'Lost one: hello.', 'choose-auto'); await begin('L-2', H, 'Lost two: hello.', 'choose-auto'); await slow('L-1', 300); await wait(3000); log('PROGRAM STARTS AGAIN', sh('heal', 'ended', hung)); log('SAID', await until(async () => /turn failed|unexpectedly/.test(await words('[data-cy=transcript]')), 90)); await lines('really lost', 'L-1'); await say('L-1', 'Go on.'); await wait(9000); await lines('goes on', 'L-1')
      await slow('L-2', 300); await wait(3000); await quit(); log('PROGRAM STARTS AGAIN', sh('heal', 'ended', hung)); mark = Date.now(); ({ app, page } = await open()); await go('L-2'); log('SAID', await until(async () => /turn failed|unexpectedly/.test(await words('[data-cy=transcript]')), 90)); await lines('lost while closed', 'L-2'); await say('L-2', 'Go on.'); await wait(9000); await lines('goes on', 'L-2')
      await end()
    }
    if (PART === 'closed') {
      // Commands left in the background while BroCrew is closed: do they go on, what does a person see afterwards, and what ends them.
      const Q = process.env.QUEUE, RAN = '/home/walk/w/ran.txt', leaves = (n, s) => `${P === 'claude' ? 'BACKGROUND' : 'RUN'} sleep ${s}; echo ${n}-done | tee -a ${RAN} THEN go.`, never = `${P === 'claude' ? 'BACKGROUND' : 'RUN'} sleep 3000 THEN go.`
      const quit = async () => { const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's') }, still = () => sh('sleepers', hung).trim(), back = async () => { mark = Date.now(); ({ app, page } = await open()); await wait(15000) }
      const head = async () => (await words('main')).slice(0, 200)
      const row = async (when, name) => { await go(name); await wait(1200); const t = await words('[data-cy=transcript]'); log('ROW', when, name, JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=tool-entry]')].map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 130)))), '| list', await page.evaluate((id) => (document.querySelector(`[data-cy="open-session-${id}"]`)?.closest('li') ?? document.querySelector(`[data-cy="open-session-${id}"]`))?.innerText.replace(/\s+/g, ' '), conv[name]), '| head', (await head()).slice(0, 130), '| end', t.slice(-260)); await shot(`closed-${when.replace(/ /g, '-')}-${name}`) }
      const start = async (name, text) => { await begin(name, H, `${name}: hello.`, 'choose-auto'); await wait(5000); await say(name, text); log('LEFT', name, await until(async () => /LEFT IT RUNNING|Tool answer/.test(await words('main')) && !/Active/.test(await head()), 60)) }
      if (Q === '5') {
        // Claude's own timer goes off while BroCrew is closed, in a program kept for its command; and one that is still to come as BroCrew is back.
        const timed = () => sh('timers', hung)
        for (const [n, m] of [['T-1', 2], ['T-2', 6]]) { await begin(n, H, `${n}: hello.`, 'choose-auto'); await wait(5000); await say(n, `TIMER ${m} THEN go.`); await wait(7000); await say(n, never); await wait(5000); await row('timer set', n) }
        log('TIMERS', timed()); await quit(); await new Promise((r) => setTimeout(r, 170000)); log('170s CLOSED', still(), 'TIMERS', timed())
        await back(); for (const n of ['T-1', 'T-2']) await row('opened again', n); log('TIMERS', timed()); await wait(240000); log('TIMERS LATER', timed()); for (const n of ['T-1', 'T-2']) await row('later', n); log('RUNNING THERE', still()); await end()
      }
      if (Q === '6') {
        // The command ends in the middle of a turn while BroCrew is closed: does Claude still look at it? And on Ask: does the next step wait for the person?
        const looked = (n) => sh('looks', hung).split('\n').join(' // ')
        await begin('M-1', H, 'M-1: hello.', 'choose-auto'); await wait(5000); await say('M-1', `BACKGROUND sleep 25; echo M-1-done | tee -a ${RAN} THEN go.`); await wait(5000); await say('M-1', 'Work on this, a slow 60 one.'); await wait(3000); log('AT WORK', still(), (await head()).slice(0, 90)); await quit()
        await new Promise((r) => setTimeout(r, 50000)); log('50s CLOSED', 'ran', sh('ran', hung).replace(/\n/g, ' '), 'memory', sh('mem', hung)); await new Promise((r) => setTimeout(r, 25000)); log('75s CLOSED', 'memory', sh('mem', hung), 'LOOKED', looked('M-1')); await new Promise((r) => setTimeout(r, 70000)); log('145s CLOSED', 'memory', sh('mem', hung), 'LOOKED', looked('M-1')); await back(); await row('opened again', 'M-1')
        { await begin('P-1', H, 'P-1: hello.', 'choose-auto'); await wait(5000); await say('P-1', `BACKGROUND sleep 20; echo P-1-done | tee -a ${RAN} THEN go.`); await wait(5000); await quit(); for (const s of [60, 120, 90, 60]) { await new Promise((r) => setTimeout(r, s * 1000)); log('CLOSED, ANOTHER', s + 's', 'memory', sh('mem', hung)) } await back(); await row('opened again', 'P-1') }
        await begin('A-1', H, 'A-1: hello.', 'choose-ask'); await wait(5000); await say('A-1', `BACKGROUND sleep 30; echo A-1-done | tee -a ${RAN} THEN ASK AGAIN.`); const ALLOW = '[data-cy=permission-allow]'; log('ASKS', await until(async () => (await page.locator(ALLOW).count()) > 0, 30)); log('ALLOW', await press(ALLOW)); await wait(6000); await row('left running', 'A-1'); await quit()
        await new Promise((r) => setTimeout(r, 70000)); log('70s CLOSED', 'ran', sh('ran', hung).replace(/\n/g, ' '), 'made', sh('file', hung), 'memory', sh('mem', hung)); await back(); await row('opened again', 'A-1'); log('CARDS', await page.locator(ALLOW).count(), 'made', sh('file', hung)); await shot('closed-ask'); log('ALLOW', await press(ALLOW)); await wait(9000); log('MADE', sh('file', hung)); await row('allowed', 'A-1'); await end()
      }
      if (Q === '3') {
        // Claude's own timer goes off while BroCrew is closed; and an agent that was given work wants to hand it back then.
        const turnsWith = (w) => sh('turns', hung).split('\n').filter((l) => l.lastIndexOf(w) > l.length - w.length - 12).length
        await begin('T-1', H, 'T-1: hello.', 'choose-auto'); await wait(5000); await say('T-1', 'TIMER 3 THEN go.'); await wait(6000); await say('T-1', never); await wait(5000); await row('timer set', 'T-1')
        await begin('W-1', H, 'W-1: hello.', 'choose-auto'); await wait(4000); await begin('G-1', H, 'G-1: hello.', 'choose-auto'); await wait(4000)
        const to = await page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv['W-1'])
        await say('G-1', `JOB ${JSON.stringify({ tool: 'give_work', args: { profile: 'brobot', to, title: 'A made-up job', brief: `BACKGROUND sleep 70; echo W-1-done | tee -a ${RAN} THEN REPLY WHEN DONE.`, definition_of_done: 'It is through.' }, check: { tool: 'list_tasks', args: {} }, find: 'A made-up job', after: 0 })} THEN go.`)
        log('WORKING THERE', to, still(), await until(async () => { await go('W-1'); return /LEFT IT RUNNING/.test(await words('[data-cy=transcript]')) }, 60)); await row('given', 'W-1'); await quit(); await new Promise((r) => setTimeout(r, 190000)); log('190s CLOSED', still(), 'ran', sh('ran', hung).replace(/\n/g, ' '), 'timer turns', turnsWith('The timer went off.')); log('JOBS', sh('jobs', hung).split('\n').slice(-8).join(' // ')); log('REPLY', sh('replies', hung))
        await back(); for (const n of ['T-1', 'W-1', 'G-1']) await row('opened again', n); await wait(100000); log('TIMER TURNS', turnsWith('The timer went off.')); for (const n of ['T-1', 'W-1', 'G-1']) await row('two minutes later', n); await press('[data-cy=rail-waiting]'); await wait(1500); log('WAITING', (await words('main')).slice(0, 700)); await end()
      }
      if (Q === '4') {
        // On this computer: a command left in the background, and BroCrew crashes; then an ordinary quit.
        const mine = () => { try { return execFileSync('pgrep', ['-fxc', 'sleep 2999'], { encoding: 'utf8' }).trim() } catch { return '0' } }
        await begin('L-1', LOCAL, 'L-1: hello.', 'choose-auto'); await wait(5000); await say('L-1', 'BACKGROUND sleep 2999 THEN go.'); log('LEFT HERE', await until(async () => mine() !== '0', 40), mine()); await wait(4000)
        app.process().kill('SIGKILL'); await new Promise((r) => setTimeout(r, 5000)); log('5s AFTER A CRASH', mine()); await new Promise((r) => setTimeout(r, 40000)); log('45s AFTER A CRASH', mine()); mark = Date.now(); ({ app, page } = await open()); await wait(20000); log('OPENED AGAIN', mine()); await row('after the crash', 'L-1')
        const before = mine(); await begin('L-2', LOCAL, 'L-2: hello.', 'choose-auto'); await wait(5000); await say('L-2', 'BACKGROUND sleep 2999 THEN go.'); await wait(6000); log('LEFT HERE', before, mine()); await quit(); await new Promise((r) => setTimeout(r, 4000)); log('AFTER A QUIT', mine()); ({ app, page } = await open()); await end()
      }
      await start('E-1', leaves('E-1', 110)); await start('N-1', never); if (Q !== '2') await start('N-2', never); await row('before', 'N-1')
      log('RUNNING THERE', still(), 'memory', sh('mem', hung)); await quit(); await new Promise((r) => setTimeout(r, 20000)); log('20s CLOSED', still(), 'memory', sh('mem', hung), 'ran', sh('ran', hung).replace(/\n/g, ' '))
      if (Q !== '2') {
        await new Promise((r) => setTimeout(r, 170000)); log('190s CLOSED', still(), 'memory', sh('mem', hung), 'ran', sh('ran', hung).replace(/\n/g, ' '), 'heard', sh('heard', hung), 'turns', sh('turns', hung).split('\n').length)
        await back(); for (const n of ['E-1', 'N-1', 'N-2']) await row('opened again', n); log('RUNNING THERE', still())
        await go('N-2'); await page.evaluate(() => document.querySelectorAll('[data-cy=tool-entry] button').forEach((b) => b.getAttribute('aria-expanded') === 'false' && b.click())); await wait(800); log('STOP THIS COMMAND', await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((e) => /Stop this command/.test(e.innerText)); b?.click(); return b ? 'pressed' : 'no such button' })); await wait(6000); log('RUNNING THERE', still()); await row('stopped by hand', 'N-2')
        await go('E-1'); for (let i = 1; i <= 7; i++) { await wait(60000); log('OPEN FOR', i + ' min', still()) } await row('after seven minutes', 'N-1'); log('RUNNING THERE', still())
      } else {
        // The next version replaces its program there; then the server is removed.
        log('VERSION', sh('version', hung)); appDir = join(here, 'apps/desktop-next'); await back(); await wait(30000); log('AFTER THE UPDATE', still(), 'version', sh('version', hung)); for (const n of ['E-1', 'N-1']) await row('updated', n); await wait(45000); await row('updated later', 'N-1'); log('HEARD', sh('heard', hung))
        await start('R-1', never); log('RUNNING THERE', still()); log('REMOVE', await page.evaluate(async ([provider, name]) => { const all = await window.api.runtime.listProviders?.().catch(() => null); const text = JSON.stringify(all ?? {}); return text.slice(0, 200) + ' ' + name }, [P, H]))
        await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(900)
        const removeIt = () => page.evaluate((name) => { const r = [...document.querySelectorAll('[data-cy=provider-connection]')].find((e) => e.textContent.includes(name)); const b = [...(r?.querySelectorAll('button') ?? [])].find((e) => /Remove/.test(e.innerText + (e.ariaLabel ?? ''))); b?.click(); return b ? 'pressed' : [...(r?.querySelectorAll('button') ?? [])].map((e) => e.innerText || e.ariaLabel).join('/') }, H)
        log('REMOVE', await removeIt()); await wait(1200); await shot('closed-remove'); log('SAYS', (await words('body')).match(/Remove this[^?]*\?[^.]*\./)?.[0]); log('CONFIRM', await page.evaluate(() => { const b = [...document.querySelectorAll('button')].filter((e) => e.offsetParent && /^Remove/.test(e.innerText.trim())).at(-1); b?.click(); return b?.innerText })); await wait(15000); log('AFTER REMOVING', still(), 'memory', sh('mem', hung)); await row('removed', 'R-1')
      }
      await end()
    }
    if (PART === 'night' || PART === 'press' || PART === 'calm' || PART === 'limit' || PART === 'handover' || PART === 'stuck' || PART === 'workday' || PART === 'lostthere' || PART === 'asking') {
      // night: agents work on a server for hours while this computer sleeps, wakes for a moment, and BroCrew is quit once. press: a night's amount in minutes, and the link breaks while it is handed over.
      const SCALE = Number(process.env.SCALE || 1), { DatabaseSync } = await import('node:sqlite'), clock = (t) => new Date(t).toISOString().slice(11, 19), rest = (s) => new Promise((r) => setTimeout(r, s * 1000)), minutes = (m) => rest(m * 60 * SCALE)
      const read = (sql, ...args) => { const db = new DatabaseSync(join(root, 'data/brobot2.sqlite'), { readOnly: true }); try { db.exec('pragma busy_timeout=4000'); return db.prepare(sql).all(...args) } finally { db.close() } }
      const real = () => { const by = {}; for (const line of sh('night', hung).split('\n')) { const m = /^(\S+) (\S+) (?:step (\d+)|(.+))$/.exec(line); if (!m) continue; const one = (by[m[2]] ??= { steps: [], other: [] }); if (m[3]) one.steps[Number(m[3])] = Date.parse(m[1]); else one.other.push(clock(Date.parse(m[1])) + ' ' + m[4]) } return by }
      const crew = [], runs = (n) => read(`select ordinal, type, created_at, payload from events where session_id=? and generation=(select max(generation) from events where session_id=?) and type in ('tool_call','tool_result') order by ordinal`, conv[n], conv[n])
      // Each numbered step of an agent: there, once, in order, and when; against what the stand-in on the server did.
      const check = (when, quiet = false) => { const did = real(); for (const n of crew) { const rows = runs(n), call = [], names = new Map(), ends = new Map(); for (const r of rows) { const e = JSON.parse(r.payload), m = r.type === 'tool_call' && new RegExp(`STEP (\\d+) of ${n}\\b`).exec(r.payload); if (m) { call.push(Number(m[1])); names.set(e.id, Number(m[1])) } else if (r.type === 'tool_result' && names.has(e.id)) ends.set(names.get(e.id), r.created_at) }
        const steps = did[n]?.steps ?? [], last = steps.length - 1, missing = []; for (let i = 1; i < last; i++) if (!names.size || !call.includes(i)) missing.push(i); const twice = call.filter((v, i) => call.indexOf(v) !== i), order = call.every((v, i) => i === 0 || v > call[i - 1]); const off = [...ends].filter(([i]) => steps[i + 1]).map(([i, at]) => [i, Math.round((at - steps[i + 1]) / 1000)]), wrong = off.filter(([, d]) => Math.abs(d) > 5)
        const ranges = missing.reduce((all, i) => { const l = all.at(-1); if (l && l[1] === i - 1) l[1] = i; else all.push([i, i]); return all }, []).map(([a, b]) => (a === b ? a : `${a}-${b}`))
        if (!quiet || missing.length || twice.length) log('CHECK', when, n, '| done there', last, '| here', new Set(call).size, '| MISSING', missing.length, ranges.slice(0, 12).join(','), '| twice', twice.length, '| in order', order, '| times off by more than 5 s', wrong.length, 'of', off.length, JSON.stringify(wrong.slice(0, 3)), JSON.stringify(wrong.slice(-2)), 'worst', Math.max(0, ...off.map(([, d]) => Math.abs(d))) + 's', '| there', (did[n]?.other ?? []).slice(-2).join(' / ')) } }
      const behindBy = () => { const did = real(); return crew.map((n) => { const last = (did[n]?.steps.length ?? 1) - 1, seen = Math.max(0, ...runs(n).slice(-12).map((r) => Number(new RegExp(`STEP (\\d+) of ${n}\\b`).exec(r.payload)?.[1] ?? 0))); return last - 1 - seen }) }
      const events = () => read('select count(*) c from events')[0].c, tree = () => { const all = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)), mine = [app.process().pid]; for (const one of mine) mine.push(...all.filter(([, up]) => up === one).map(([pid]) => pid)); return mine }
      let pids = []; const ours = () => { let kb = 0; try { pids = tree() } catch { return 'closed' } for (const pid of pids) try { kb += Number(/Pss:\s+(\d+)/.exec(execFileSync('cat', [`/proc/${pid}/smaps_rollup`], { encoding: 'utf8' }))?.[1] ?? 0) } catch {} return Math.round(kb / 1024) + 'MB' }
      const sizes = (when) => { let made = ''; try { made = `events here ${events()}, database ${Math.round(Number(execFileSync('du', ['-sk', join(root, 'data')], { encoding: 'utf8' }).split('\t')[0]) / 1024)}MB` } catch (e) { made = String(e).slice(0, 80) } log('SIZES', when, clock(Date.now()), '|', sh('sizes', hung).split('\n').at(-1), '|', made, '| app', ours()) }
      // How long the app and its window take to answer, asked all the time; only the slow answers are kept.
      const feel = () => { let on = true; const slow = { app: [], window: [] }, mine = app, its = page; const loop = async (what, ask) => { while (on) { const t = Date.now(); await ask().catch(() => {}); const d = Date.now() - t; if (d > 300) slow[what].push(`${clock(t)} ${d}ms`); await rest(0.1) } }; void loop('app', () => mine.evaluate(() => 1)); void loop('window', () => its.evaluate(() => 1)); return () => { on = false; for (const w of ['app', 'window']) log('SLOW ANSWERS', w, slow[w].length, 'longest', Math.max(0, ...slow[w].map((l) => Number(/(\d+)ms/.exec(l)[1]))) + 'ms', '|', slow[w].slice(0, 14).join(', ')) } }
      const caughtUp = async (when, limit = 300) => { const t = Date.now(), before = events(); let said = 0; for (;;) { const by = behindBy(); if (by.every((d) => d <= 1)) { log('CAUGHT UP', when, 'after', ((Date.now() - t) / 1000).toFixed(1) + 's', 'events taken in', events() - before); return true } if (Date.now() - t > limit * 1000) { log('NOT CAUGHT UP', when, 'in', limit + 's', 'behind by steps', by.join('/'), 'events taken in', events() - before); return false } if (Date.now() - t > said) { said += 20000; log('BEHIND', when, by.join('/'), 'events', events() - before) } await rest(1) } }
      let asleep = []; const sleep = async (m, when) => { asleep = tree(); for (const pid of asleep) process.kill(pid, 'SIGSTOP'); sh('hit', 'network', hung); log('ASLEEP', when, clock(Date.now()), asleep.length, 'programs'); await minutes(m) }
      const wake = (when) => { sh('heal', 'network', hung); for (const pid of asleep) try { process.kill(pid, 'SIGCONT') } catch {} log('AWAKE', when, clock(Date.now())) }
      const quit = async () => { const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 90000))]); log('QUIT', clock(q), 'took', ((Date.now() - q) / 1000).toFixed(1) + 's') }, back = async (when) => { const t = Date.now(); mark = t; ({ app, page } = await open()); log('OPENED', when, clock(t), 'window after', ((Date.now() - t) / 1000).toFixed(1) + 's') }
      const work = async (n, spec, mode = 'choose-auto') => { await begin(n, H, `${n}: hello.`, mode); await wait(5000); await say(n, `NIGHT ${JSON.stringify({ who: n, ...spec })} THEN go.`); if (spec.ask === undefined) crew.push(n); await wait(2500) }
      const look = async (when, n) => { const t = Date.now(); await go(n); const shown = await until(async () => (await page.locator('[data-cy=transcript]').innerText({ timeout: 4000 })).length > 200, 60); log('LOOK', when, n, 'shown', shown, 'whole', Date.now() - t + 'ms', '| head', (await words('main').catch(() => 'no main')).slice(0, 130), '| end', (await words('[data-cy=transcript]').catch(() => 'nothing')).slice(-160)); await shot(`night-${when.replace(/ /g, '-')}-${n}`) }
      const use = async (when) => { const t = Date.now(), before = (await (async () => { await go('L-1'); return words('[data-cy=transcript]') })().catch(() => '')).split(/Answer \d+\./).length; await say('L-1', `Good day, ${when}.`); log('WRITING HERE', when, 'answer after', await until(async () => (await words('[data-cy=transcript]')).split(/Answer \d+\./).length > before, 120), 'whole', ((Date.now() - t) / 1000).toFixed(1) + 's') }
      const cards = async (when) => { await press('[data-cy=rail-waiting]'); await wait(1500); log('WAITING ON YOU', when, (await words('main').catch(() => '')).slice(0, 420)); await shot(`night-${when.replace(/ /g, '-')}-waiting`) }
      await begin('L-1', LOCAL, 'L-1: hello.', 'choose-auto'); sizes('start')
      const kinds = (when) => log('KINDS', when, JSON.stringify(read('select type, count(*) c, sum(length(payload)) b from events group by type order by c desc').slice(0, 8).map((k) => `${k.type} ${k.c} ${Math.round(k.b / 1024)}KB`)))
      const all = ['W-1', 'W-2', 'W-3', 'W-4'], done_ = () => { const did = real(); return crew.every((n) => (did[n]?.other ?? []).some((l) => /DONE/.test(l))) }
      if (PART === 'calm') {
        // A morning: everything was done while BroCrew was closed, and nothing goes on. How long until it is all here, and can one work meanwhile?
        for (const n of all) { await begin(n, H, `${n}: hello.`, 'choose-auto'); await wait(3000) }
        for (const m of (process.env.ROUNDS || '5,15,45').split(',').map(Number)) { crew.length = 0; for (const n of all) { const who = `${n}-${m}m`; conv[who] = conv[n]; await say(n, `NIGHT ${JSON.stringify({ who, gap: 1.5, words: 60, kb: 3, big: 20, min: m })} THEN go.`); crew.push(who); await wait(1500) }
          await go('H-1'); const had = events(); await quit(); log('ALL DONE THERE', await (async () => { const t = Date.now(); while (!done_() && Date.now() - t < (m + 5) * 60000) await rest(5); return ((Date.now() - t) / 60000).toFixed(1) + ' min' })()); await rest(5); sizes(`closed, ${m} min of work`); await back(`after ${m} min of work`); const done = feel()
          await Promise.all([caughtUp(`after ${m} min of work`, 900), (async () => { await use(`after ${m} min of work`); await look(`after ${m} min of work`, 'W-1') })()]); log('EVENTS', `${m} min of work`, events() - had); await rest(20); done(); kinds(`after ${m} min`); sizes(`all here, ${m} min of work`); check(`after ${m} min of work`); await say('W-1', `MORNING ${m}: what did you do?`); await wait(10000) }
        await quit(); await end()
      }
      if (PART === 'handover') {
        // The hand-over breaks off in every way a person's morning can: is everything there afterwards, once and in order?
        const R = 'R-1'; await begin(R, H, 'R-1: hello.', 'choose-auto'); await go('L-1'); const idle = Date.now()
        for (const n of all) await work(n, { min: 100000, gap: 0.8, words: 120, kb: 3, big: 20 })
        // Put to sleep after five idle minutes, and started again in its place.
        await until(async () => Date.now() - idle > 325000, 330); await say(R, `NIGHT ${JSON.stringify({ who: R, min: 100000, gap: 0.8, words: 120, kb: 3, big: 20 })} THEN go.`); crew.push(R); await rest(25); check('working'); sizes('working')
        const away = async (s, when) => { await quit(); await rest(s); sizes(`closed, ${when}`) }, taking = async (n) => { const had = events(); return until(async () => events() - had > n, 40) }, settle = async (when) => { const done = feel(); await caughtUp(when, 420); await rest(15); done(); check(when); sizes(when) }
        await away(150, 'before two cuts'); log('LINE', sh('rate', hung, '8mbit')); let was = Number(sh('sent', hung)); await back('on a slow line')
        for (const k of [1, 2]) { log('ON ITS WAY', k, await until(async () => Number(sh('sent', hung)) > was + 2500000, 90), Number(sh('sent', hung)) - was, 'bytes'); const e = events(); sh('hit', 'network', hung); log('CUT', k, clock(Date.now()), 'events here', e); await rest(95); sh('heal', 'network', hung); was = Number(sh('sent', hung)) }
        log('LINE', sh('rate', hung, 'off')); await settle('after two cuts')
        for (const [how, n] of [['killed at once', 1], ['killed in the middle', 4000], ['killed late', 9000]]) { await away(100, `before ${how}`); await back(`to be ${how}`); log('TAKING', await taking(n)); const pid = app.process().pid; for (const one of tree()) try { process.kill(one, 'SIGKILL') } catch {} log('KILLED', how, pid, 'events here', events()); await rest(6); await back(`after ${how}`); await settle(`after ${how}`) }
        await away(100, 'before a quit in the middle'); await back('to quit'); log('TAKING', await taking(1500)); await quit(); await rest(5); await back('after a quit in the middle'); await settle('after a quit in the middle')
        await away(100, 'before a sleep in the middle'); await back('to sleep'); log('TAKING', await taking(1500)); await sleep(1.5 / SCALE, 'in the middle'); wake('after it'); await settle('after a sleep in the middle')
        await rest(20); check('at the end'); for (const n of ['W-1', R]) await look('at the end', n); log('TOLD', JSON.stringify(read("select payload from events where type='user_turn' and session_id=? limit 9", conv['W-1']).map((x) => String(JSON.parse(x.payload).text).slice(0, 60)))); log('JOURNAL', sh('journal', hung)); await quit(); await end()
      }
      if (PART === 'limit') {
        // A small server: agents work on and on while BroCrew is closed, until something gives.
        for (const n of all) await work(n, { min: 100000, gap: 1.5, words: 60, kb: 3, big: 20 }); await go('W-1'); await quit(); const t = Date.now(); let gone = false
        while (!gone && Date.now() - t < Number(process.env.ROUNDS || 150) * 60000) { await rest(60); sizes(`closed for ${Math.round((Date.now() - t) / 60000)} min`); gone = !/restarts 0(\+0)* /.test(sh('sizes', hung)) }
        log('IT GAVE WAY', gone, 'after', ((Date.now() - t) / 60000).toFixed(1), 'min', '| JOURNAL', sh('journal', hung)); await rest(60); sizes('after that'); const did = real(); log('STEPS DONE THERE', crew.map((n) => `${n} ${did[n].steps.length - 1} last ${clock(did[n].steps.at(-1))}`).join(' | ')); await back('after that'); await rest(20); check('after that'); await rail(); for (const n of all) await look('after that', n); await cards('after that'); await say('W-1', 'MORNING 1: what did you do?'); await wait(20000); await look('asked after that', 'W-1'); await end()
      }
      if (PART === 'workday') {
        // An ordinary day on this computer: one long conversation, open, and four more agents at work. How often is every message searched, and what does it cost?
        const night = (who, spec) => `NIGHT ${JSON.stringify({ who, kb: 1, big: 50, ...spec })} THEN go.`
        await say('L-1', night('L-1', { gap: 0.2, words: 60, min: 5, names: true })); for (const n of ['L-2', 'L-3', 'L-4', 'L-5']) { await begin(n, LOCAL, `${n}: hello.`, 'choose-auto'); await wait(3000); await say(n, night(n, { gap: 5, words: 60, min: 60 })); await wait(1500) }
        await rest(270); await go('L-1'); await until(async () => /NIGHT DONE/.test(await words('[data-cy=transcript]')), 120); await say('L-1', night('L-1b', { gap: 5, words: 60, min: 60, names: true })); await rest(15)
        const shown = await page.evaluate(() => ({ rows: document.querySelector('[data-cy=transcript]')?.children.length, words: document.querySelectorAll('.markdown-words').length })); log('SHOWN', JSON.stringify(shown))
        const cdp = await page.context().newCDPSession(page); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); const done = feel(), before = events(); await cdp.send('Profiler.start'); await rest(60); const { profile } = await cdp.send('Profiler.stop'); done(); log('A MINUTE', 'events saved', events() - before)
        { const at = new Map(profile.nodes.map((n) => [n.id, n])), up = new Map(), ms = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) up.set(c, n.id); profile.samples.forEach((id, i) => { const seen = new Set(); for (let k = id; k !== undefined; k = up.get(k)) { const f = at.get(k).callFrame.functionName || '(anonymous)'; if (!seen.has(f)) { seen.add(f); ms.set(f, (ms.get(f) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000) } } })
          log('COST IN A MINUTE', ['(idle)', 'flushJobs', 'markPathsIn', 'pathsNamedIn', 'panelRuns', 'sessionPanel', 'renderChatMarkdown', '(garbage collector)'].map((f) => `${f} ${Math.round(ms.get(f) ?? 0)}ms`).join(' | ')) }
        await cdp.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false }); await rest(60); const { result } = await cdp.send('Profiler.takePreciseCoverage'); await cdp.send('Profiler.stopPreciseCoverage'); const count = {}; for (const script of result) for (const f of script.functions) if (['markPathsIn', 'pathsNamedIn', 'acceptLiveness', 'acceptEvent', 'useMessagePaths', 'resolve', 'resolveMessagePaths'].includes(f.functionName)) count[f.functionName] = (count[f.functionName] ?? 0) + f.ranges[0].count
        log('CALLS IN A MINUTE', JSON.stringify(count)); await shot('day'); await quit(); await end()
      }
      if (PART === 'asking') {
        // This computer falls asleep while its server's answer is on its way: BroCrew has just asked for what it missed, over a slow line. What times do the steps get?
        const sent = () => Number(sh('sent', hung)), away = async () => /Disconnected\.|Checking…/.test(await main())
        for (const n of ['W-1', 'W-2', 'W-3']) await work(n, { min: 100000, gap: 3, words: 30, kb: 3, big: 20 }); await rest(20); check('before')
        for (const k of [1, 2]) {
          await go('W-1'); sh('hit', 'network', hung); log('LINE GONE', k, clock(Date.now()), 'noticed', await until(away, 150)); await rest(100)
          log('LINE', sh('rate', hung, '300kbit')); const was = sent(); sh('heal', 'network', hung); const met = await until(async () => sent() > was + 60000, 90)
          const kept = behindBy().join('/'); await sleep(5 / SCALE, `${k}, while the answer is on its way`); log('ASKED', k, 'on its way', met, 'bytes', sent() - was, '| behind by steps', kept)
          sh('rate', hung, 'off'); wake(`${k}`); await caughtUp(`after sleep ${k}`, 240); await rest(25); check(`after sleep ${k}`)
        }
        await end()
      }
      if (PART === 'lostthere') {
        // BroCrew's program on the server restarts: one agent had finished by then, one was at work, and one was at work while BroCrew was open. What does each conversation say?
        const steps = (n) => (real()[n]?.steps.length ?? 1) - 1, notices = () => page.evaluate(() => [...document.querySelectorAll('[data-cy=transcript] [data-cy*=notice], [data-cy=transcript] [data-cy*=error]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()).filter((t, i, all) => t && all.indexOf(t) === i))
        const said = async (when, n) => { await look(when, n); const all = await words('[data-cy=transcript]').catch(() => ''); log('SAYS', when, n, '| notices', JSON.stringify(await notices()), '| the line', all.split('Some steps may be missing here, and the work may already be done. Ask the agent what it did.').length - 1, '| stopped unexpectedly', /stopped unexpectedly/.test(all), '| steps shown', runs(n).filter((r) => r.type === 'tool_call').length, 'done there', steps(n)) }
        await work('R-1', { gap: 2, words: 30, min: 1 }); await work('R-2', { gap: 2, words: 30, min: 100000 }); await rest(12); await go('L-1'); await quit()
        const isDone = () => (real()['R-1']?.other ?? []).some((l) => /DONE/.test(l)); for (let t = 0; t < 150 && !isDone(); t += 3) await rest(3); log('R-1 FINISHED THERE', isDone(), 'steps', steps('R-1'), '| R-2 at step', steps('R-2')); await rest(8)
        log('RESTARTS', sh('restart', hung)); await rest(12); await back('after the restart'); await rest(45); await rail()
        for (const n of ['R-1', 'R-2']) await said('after the restart', n); await cards('after the restart')
        for (const n of ['R-1', 'R-2']) { await go(n); await say(n, 'MORNING 1: what did you do?'); log('ANSWERS', n, await until(async () => /MORNING 1[^]*Answer|Answer[^]*MORNING 1/.test((await words('[data-cy=transcript]')).slice(-900)), 60)); await wait(5000); await said('asked', n) }
        await work('R-3', { gap: 2, words: 30, min: 100000 }); await rest(15); await go('R-3'); log('RESTARTS', 'while open', sh('restart', hung)); await rest(75); await said('restarted while open', 'R-3'); await say('R-3', 'MORNING 1: what did you do?'); await wait(20000); await said('asked after that', 'R-3'); await end()
      }
      if (PART === 'stuck') {
        // The conversation left open is the one a lot arrives in. What does the page do meanwhile?
        for (const n of ['W-1', 'W-2', 'W-3', 'W-4']) await work(n, { min: 100000, gap: 0.4, words: 200, kb: 3, big: 20 }); await rest(20); sizes('working')
        for (const s of (process.env.ROUNDS || '300').split(',').map(Number)) {
          await go('W-1'); await rest(3); await quit(); await rest(s); sizes(`closed for ${s}s`); await back(`after ${s}s`)
          const cdp = await page.context().newCDPSession(page); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 2000 }); await cdp.send('Profiler.start'); const began = Date.now(), done = feel(), all_ = caughtUp(`after ${s}s`, 600)
          const free = async (limit) => { const t = Date.now(); let ok = 0; while (Date.now() - t < limit * 1000) { const a = Date.now(); await Promise.race([page.evaluate(() => 1).catch(() => 0), rest(20)]); if (Date.now() - a < 200) { if (++ok > 15) return ((Date.now() - t) / 1000).toFixed(0) + ' s' } else ok = 0; await rest(0.3) } return `not in ${limit} s` }
          const top = (profile, when) => { const by = new Map(), hits = new Map(), kids = new Map(profile.nodes.map((n) => [n.id, n])), dt = profile.timeDeltas; profile.samples.forEach((id, i) => hits.set(id, (hits.get(id) ?? 0) + (dt[i] ?? 0) / 1000)); const parent = new Map(); for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id); const name = (n) => `${n.callFrame.functionName || '(anonymous)'} ${n.callFrame.url.split('/').pop()}:${n.callFrame.lineNumber + 1}`; const whole = new Map()
            for (const [id, ms] of hits) { const n = kids.get(id); by.set(name(n), (by.get(name(n)) ?? 0) + ms); const seen = new Set(); for (let at = id; at !== undefined; at = parent.get(at)) { const k = name(kids.get(at)); if (!seen.has(k)) { seen.add(k); whole.set(k, (whole.get(k) ?? 0) + ms) } } }
            const list = (m) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 34).map(([k, v]) => `${Math.round(v)}ms ${k}`).join(' | '); log('PROFILE SELF', when, list(by)); log('PROFILE WHOLE', when, list(whole)) }
          await rest(40); const first = await Promise.race([cdp.send('Profiler.stop'), rest(900)]); log('RECORDING ENDED', ((Date.now() - began) / 1000).toFixed(0) + ' s after opening'); if (first?.profile) { top(first.profile, `after ${s}s`); (await import('node:fs')).writeFileSync(`shots/stuck-${s}.cpuprofile`, JSON.stringify(first.profile)) }
          log('THE PAGE ANSWERS AGAIN', await free(900)); await Promise.race([all_, rest(60)]); done(); log('PAGE', JSON.stringify(await page.evaluate(() => ({ nodes: document.querySelectorAll('*').length, transcript: document.querySelector('[data-cy=transcript]')?.querySelectorAll('*').length, rows: document.querySelector('[data-cy=transcript]')?.children.length })).catch((e) => String(e).slice(0, 80)))); sizes(`open after ${s}s`); check(`after ${s}s`)
        }
        await quit(); await end()
      }
      if (PART === 'press') {
        // Four agents make about as many events in minutes as in a night of hours.
        for (const n of ['W-1', 'W-2', 'W-3', 'W-4']) await work(n, { min: 100000, gap: 0.4, words: 200, kb: 3, big: 20 }); await rest(20); sizes('working'); check('working')
        for (const s of (process.env.ROUNDS || '60,300,900').split(',').map(Number)) { await quit(); await rest(s * SCALE); sizes(`closed for ${s}s`); await back(`after ${s}s`); const done = feel(); await Promise.all([caughtUp(`after ${s}s`, 600), (async () => { await use(`after ${s}s`); await look(`after ${s}s`, 'W-1') })()]); done(); sizes(`open after ${s}s`); check(`after ${s}s`) }
        // The line is slow, and breaks while the server hands over what it kept.
        await quit(); await rest(240 * SCALE); log('LINE', sh('rate', hung, '8mbit')); const was = Number(sh('sent', hung)); await back('on a slow line'); const met = await until(async () => Number(sh('sent', hung)) > was + 3000000, 60); log('ON ITS WAY', met, Number(sh('sent', hung)) - was, 'bytes'); sh('hit', 'network', hung); log('CUT', clock(Date.now()), 'events here', events()); await rest(100); sh('heal', 'network', hung); log('LINE', sh('rate', hung, 'off')); { const done = feel(); await caughtUp('after a cut in the hand-over', 240); done() } await rest(20); sizes('after the cut'); check('after the cut'); await look('after the cut', 'W-1')
        log('JOURNAL', sh('journal', hung)); await end()
      }
      // The night, in minutes: awake 5, asleep 60, awake for 45 s, asleep 60, awake for 20 s, asleep 30, awake 3, BroCrew closed 60, open 3, asleep 55, morning.
      const whole = 290 * SCALE, timer = setInterval(() => sizes('every five minutes'), 300000 * Math.max(SCALE, 0.2)), spec = { gap: 20, words: 60, kb: 3, big: 20 }
      await work('W-1', { ...spec, min: whole }); await work('W-2', { ...spec, min: whole, gap: 35 }); await work('W-3', { ...spec, min: 90 * SCALE }); await work('W-4', { ...spec, min: 200 * SCALE, gap: 12, words: 120 }); await work('P-1', { ask: 100 * SCALE, run: 'touch /home/walk/w/made-in-the-night.txt' }, 'choose-ask')
      log('ALL AT WORK', clock(Date.now())); await rail(); await minutes(5); check('evening')
      await sleep(60, 'first'); wake('for 45 s'); await rest(45); check('45 s awake'); await sleep(60, 'second'); wake('for 20 s'); await rest(20); await sleep(30, 'third'); wake('for three minutes'); { const done = feel(); await caughtUp('at night'); done() } await minutes(3); check('at night'); await cards('at night'); sizes('before the quit')
      await quit(); await minutes(60); sizes('closed for an hour'); await back('at night'); { const done = feel(); await caughtUp('opened at night'); done() } await minutes(3); check('opened at night'); await cards('opened at night'); await sleep(55, 'fourth')
      // In the morning the line is slow, and falls silent for 100 s while the server hands over what it kept.
      log('LINE', sh('rate', hung, '8mbit')); const sentBefore = Number(sh('sent', hung)), hadBefore = events(), enough = 1000000 * Math.max(SCALE, 0.05)
      const silent = async () => { const met = await until(async () => Number(sh('sent', hung)) > sentBefore + enough, 120); const kept = behindBy().join('/'); sh('hit', 'network', hung); log('CUT', clock(Date.now()), 'on its way', met, Number(sh('sent', hung)) - sentBefore, 'bytes | taken in by then', events() - hadBefore, 'events | behind by steps', kept); await rest(100); sh('heal', 'network', hung); log('LINE BACK', clock(Date.now()), sh('rate', hung, 'off')) }
      wake('MORNING'); { const done = feel(); await Promise.all([silent(), caughtUp('in the morning', 600), (async () => { await look('morning', 'W-1'); await use('in the morning') })()]); done() }
      sizes('morning'); check('morning'); await rail(); for (const n of ['W-1', 'W-3', 'W-4', 'P-1']) await look('morning seen', n); await cards('morning'); await go('P-1'); await wait(1500); const ALLOW = '[data-cy=permission-allow]'; log('ASKED IN THE NIGHT', 'cards', await page.locator(ALLOW).count(), '| made', sh('ls', hung)); log('ALLOW', await press(ALLOW)); log('GOES ON', await until(async () => /MADE IT/.test(await words('[data-cy=transcript]')), 60), '| made', sh('ls', hung)); await shot('night-allowed')
      log('A WORKER ENDS', await until(async () => { await go('W-1'); return /NIGHT DONE after/.test(await words('[data-cy=transcript]')) }, 1500)); await say('W-1', 'MORNING 1: what did you do?'); await wait(15000); await look('asked in the morning', 'W-1'); check('at the end'); clearInterval(timer); sizes('at the end'); await quit(); await back('to read it again'); await wait(15000); check('read again'); for (const n of ['W-1', 'W-4']) await look('read again', n); sizes('very end'); log('JOURNAL', sh('journal', hung)); for (const [n, one] of Object.entries(real())) log('THERE', n, one.steps.length - 1, one.other.join(' / ')); await end()
    }
    if (PART === 'times') {
      // Which times stand beside what an agent on a server did while BroCrew was closed (0), its link gone (1), or this computer asleep (2, minutes in SLEEP).
      const Q = process.env.QUEUE === '4' ? '0' : process.env.QUEUE /* 4: as 0, with a server whose clock is hours wrong and is set meanwhile */, { DatabaseSync } = await import('node:sqlite'), clock = (t) => new Date(t).toISOString().slice(11, 19)
      const book = (name) => { const db = new DatabaseSync(join(root, 'data/brobot2.sqlite'), { readOnly: true }); try { const last = db.prepare('select max(generation) g from events where session_id=?').get(conv[name]).g; let before = 0
        for (const { ordinal, created_at, type, payload } of db.prepare('select ordinal,created_at,type,payload from events where session_id=? and generation=? order by ordinal').all(conv[name], last)) { const e = JSON.parse(payload); if (/delta|^(activity|thinking|context_reading|provider_usage|tool_inventory|provider_commands)$/.test(type)) continue
          log('ROW', name, ordinal, clock(created_at), created_at < before ? 'BEFORE THE ONE ABOVE' : '', created_at > Date.now() + 500 ? 'IN THE FUTURE' : '', type, e.state ?? '', String(e.text ?? e.message ?? e.output ?? JSON.stringify(e.input ?? '')).replace(/\s+/g, ' ').slice(0, 70), e.durationMs === undefined ? '' : `took ${Math.round(e.durationMs / 1000)}s`); before = created_at }
        const row = db.prepare('select updated_at from provider_session where id=?').get(conv[name]); log('LAST ACTIVE', name, clock(row.updated_at)) } finally { db.close() } }
      const seen = async (when, name) => { await go(name); await wait(1500); await page.evaluate(() => document.querySelectorAll('[data-cy=tool-entry] button').forEach((b) => b.getAttribute('aria-expanded') === 'false' && b.click())); await wait(500)
        log('PAGE', when, name, 'now', clock(Date.now()), '|', (await words('main')).slice(0, 140), '…', (await words('[data-cy=transcript]')).slice(-900)); log('MARKED', name, JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=transcript] [data-at], [data-cy=transcript] .time')].map((e) => `${e.dataset.at ?? e.innerText}`)))); await shot(`times-${when.replace(/ /g, '-')}-${name}`) }
      const there = () => sh('clock', hung).split('\n').forEach((l) => log('REAL', l)), rest = (s) => new Promise((r) => setTimeout(r, s * 1000))
      await begin('N-1', H, 'N-1: hello.', 'choose-auto'); await wait(6000); await begin('S-1', H, 'S-1: hello.', 'choose-auto'); await wait(6000)
      await say('N-1', 'STEPS sleep 40; echo one NEXT sleep 45; echo two THEN go.'); await say('S-1', 'Think about it, a slow 80 one.'); await wait(4000); await rail(); log('LEAVES AT', clock(Date.now()))
      if (Q === '0') { const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's'); await rest(260); there(); mark = Date.now(); log('OPENS AT', clock(mark)); ({ app, page } = await open()); await wait(15000) }
      if (Q === '1') { sh('hit', 'network', hung); await rest(75); await rail(); await rest(185); sh('heal', 'network', hung); log('BACK AT', clock(Date.now())); there(); log('MET AGAIN', await until(async () => { await go('N-1'); return /BOTH STEPS|Answer \d+\.[^]*Answer \d+\./.test((await words('[data-cy=transcript]')).split('STEPS')[1] ?? '') }, 120)); await wait(5000) }
      if (Q === '2') { const tree = () => { const all = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)), mine = [app.process().pid]; for (const one of mine) mine.push(...all.filter(([, up]) => up === one).map(([pid]) => pid)); return mine }
        const asleep = tree(); for (const pid of asleep) process.kill(pid, 'SIGSTOP'); sh('hit', 'network', hung); log('ASLEEP', asleep.length, 'programs'); await rest(260); there(); sh('heal', 'network', hung); await rest(2); for (const pid of asleep) try { process.kill(pid, 'SIGCONT') } catch {} ; log('WAKES AT', clock(Date.now())); await wait(100000) }
      if (Q === '3') {
        // Short sleeps: does the link outlive them, and what time does an answer get that waited in it?
        const tree = () => { const all = execFileSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)), mine = [app.process().pid]; for (const one of mine) mine.push(...all.filter(([, up]) => up === one).map(([pid]) => pid)); return mine }
        await wait(95000)
        for (const s of [30, 60, 100, 150, 220, 300]) { await say('S-1', `Sleep of ${s}, a slow 8 one.`); await wait(3000); const asleep = tree(), ssh = () => { try { return execFileSync('pgrep', ['-x', 'ssh'], { encoding: 'utf8' }).trim().split('\n').join(',') } catch { return 'none' } }, was = ssh(); for (const pid of asleep) process.kill(pid, 'SIGSTOP'); sh('hit', 'network', hung); await rest(s); sh('heal', 'network', hung); for (const pid of asleep) try { process.kill(pid, 'SIGCONT') } catch {}
          const woke = clock(Date.now()), there_ = await until(async () => { await go('S-1'); const t = await words('[data-cy=transcript]'); return /Answer \d+\./.test(t.split(`Sleep of ${s},`).at(-1).slice(30)) && !/slow 8 one\.$/.test(t) }, 150); await wait(6000); log('SLEPT', s, 'woke', woke, 'answer there after', there_, 'ssh', was, '->', ssh(), 'real', sh('clock', hung).split('\n').filter((l) => /answered/.test(l)).at(-1)); }
        await wait(20000); book('S-1'); await seen('short sleeps', 'S-1'); await end()
      }
      for (const n of ['H-1', 'N-1', 'S-1']) { await seen('back', n); book(n) }
      await rail(); await say('N-1', 'One more after that.'); await wait(8000); await seen('one more', 'N-1'); book('N-1'); await rail()
      await again('to read it from the record'); await wait(12000); for (const n of ['N-1', 'S-1']) { await seen('read again', n); book(n) } await rail(); there(); await end()
    }
    if (PART === 'shown') {
      // What agents show the person: the lists, the press, a second agent, a deleted file, a server away, and an older BroCrew on the same workspace.
      const { writeFileSync, unlinkSync, renameSync } = await import('node:fs'), mine = join(root, 'bakery'); mkdirSync(mine, { recursive: true })
      const file = (name, text) => { writeFileSync(join(mine, name), text); return join(mine, name) }
      const there = (cmd) => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, cmd], { encoding: 'utf8', timeout: 20000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } }
      const watch = () => app.evaluate(({ shell }) => { globalThis.walkOpened = []; shell.openPath = async (path) => { globalThis.walkOpened.push('opened ' + path); return '' }; shell.showItemInFolder = (path) => { globalThis.walkOpened.push('in its folder ' + path) } })
      const pressed = () => app.evaluate(() => globalThis.walkOpened.splice(0)); await watch()
      const list = () => page.evaluate(() => window.api.runtime.documents().then((all) => all.map((d) => ({ title: d.title, about: d.about, opens: d.opens, server: d.server, at: d.updatedAt && Math.round((Date.now() - d.updatedAt) / 1000) + ' s ago', in: d.conversations.length, id: d.id })), (e) => 'REFUSED ' + e))
      const idOf = async (title) => { const all = await list(); return Array.isArray(all) ? all.find((d) => d.title === title)?.id : undefined }
      const tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy)
      const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))
      const files = async (when) => { await comeBack(); await press('[data-cy=main-tab-files]'); await wait(1500); log('FILES', when, JSON.stringify(await list())); log('FILES TAB', when, '|', JSON.stringify(await textsOf('[data-cy=conversation-files]'))); await shot(`files-${when.replace(/\W+/g, '-')}`); await press('[data-cy=main-tab-conversation]'); await wait(400) }
      const here_ = async (name, when) => { await go(name); await wait(1200); log('FILES HERE', name, when, '|', JSON.stringify(await textsOf('[data-cy=card-files], [data-cy=session-files], [data-cy=documents-here]'))); log('LINES', name, when, '|', JSON.stringify(await textsOf('[data-cy=shown-file]'))); await shot(`here-${name}-${when.replace(/\W+/g, '-')}`) }
      const act = async (name, tool, args, want = /DONE\.|LEFT UNDONE|COULD NOT/) => { await go(name); const before = (await words('[data-cy=transcript]')).split(want).length; await say(name, `JOB ${JSON.stringify({ tool, args })} THEN`); const took = await until(async () => (await words('[data-cy=transcript]')).split(want).length > before, 90); log('AGENT', name, tool, JSON.stringify(args).slice(0, 160), took, '|', (await words('[data-cy=transcript]')).slice(-330)) }
      const read = async (title) => { const id = await idOf(title); return page.evaluate((id) => window.api.runtime.readResource({ resourceId: id ?? 'doc_none' }).then((r) => JSON.stringify(r).slice(0, 260)), id) }
      const open_ = async (title) => { await press('[data-cy=main-tab-files]'); await wait(900); const did = await page.evaluate((title) => { const e = [...document.querySelectorAll('[data-cy=conversation-files] button')].find((b) => b.innerText.includes(title) && b.offsetParent); if (!e) return 'no such row'; e.click(); return 'pressed' }, title); await wait(2500); log('PRESS', title, did, '| system', JSON.stringify(await pressed()), '| viewer', JSON.stringify((await textsOf('[data-cy=canonical-document-viewer]')).map((t) => t.slice(0, 300)))); await shot(`press-${title.replace(/\W+/g, '-')}`); await page.keyboard.press('Escape'); await wait(600); await press('[data-cy=main-tab-conversation]') }

      const line = async (name, title, what = 'open') => { await go(name); await wait(900); const did = await page.evaluate(([title, what]) => { const all = [...document.querySelectorAll('[data-cy=shown-file]')].filter((e) => e.innerText.includes(title)), e = all.at(-1); const b = e?.querySelector(`[data-cy=shown-file-${what}]`) ?? (what === 'open' ? e?.querySelector('[data-cy=shown-file-link]') : null); if (!e) return 'no such line'; if (!b) return 'no such press: ' + [...e.querySelectorAll('button, a')].map((x) => x.dataset.cy + ' ' + x.innerText).join(' / '); b.scrollIntoView(); b.click(); return 'pressed ' + b.innerText }, [title, what]); await wait(2500); log('LINE PRESS', name, title, what, did, '| system', JSON.stringify(await pressed()), '| viewer', JSON.stringify((await textsOf('[data-cy=canonical-document-viewer]')).map((t) => t.slice(0, 260))), '| failed', JSON.stringify(await textsOf('[data-cy=shown-file-failed]'))); await shot(`line-${title.replace(/\W+/g, '-')}-${what}`); await page.keyboard.press('Escape'); await wait(600) }
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await begin('L-2', LOCAL, 'Local two: hello.', 'choose-auto'); await go('L-1')
      await files('first day'); await here_('L-1', 'first day')
      const progress = file('progress.md', '# Website progress\n\nThe home page is ready.\n'); file('prices.html', '<title>Prices and opening hours</title><p>Rye 3</p>'); file('oven.zip', 'PK'); file('loaf.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
      await act('L-1', 'find_shown', {}); await act('L-1', 'show_to_person', { target: progress, about: "what's done and what's next" })
      await files('one shown'); await here_('L-1', 'one shown'); await here_('L-2', 'one shown'); await open_('Website progress')
      file('progress.md', '# Website progress\n\nThe home page and the weekend menu are ready.\n')
      await act('L-2', 'find_shown', { words: 'progress' }); await act('L-2', 'show_to_person', { target: progress, what_changed: 'The menu is ready' })
      await files('shown by a second agent'); await here_('L-2', 'shown by a second agent'); await here_('L-1', 'shown by a second agent'); await open_('Website progress')
      for (const [target, title] of [[join(mine, 'prices.html')], [join(mine, 'oven.zip'), 'The oven app'], [join(mine, 'loaf.png'), 'A loaf']]) await act('L-1', 'show_to_person', { target, ...(title && { title }) })
      for (const target of [mine, join(mine, 'none.md'), 'https://bakery.example/menu']) await act('L-1', 'show_to_person', { target })
      await files('six kinds'); await here_('L-1', 'six kinds'); await line('L-2', 'Website progress'); await line('L-1', 'Prices and opening hours'); await line('L-1', 'Prices and opening hours', 'reveal'); await line('L-1', 'The oven app'); await line('L-1', 'bakery'); for (const title of ['Prices and opening hours', 'The oven app', 'A loaf']) await open_(title)
      log('ON THE SERVER', there('printf "# Baking list\\n\\nrye\\n" > ~/w/list.md; head -c 30 /dev/urandom > ~/w/oven.bin; ls -l ~/w'))
      await act('H-1', 'show_to_person', { target: 'list.md', about: 'what to bake' }); await act('H-1', 'show_to_person', { target: '/home/walk/w/oven.bin' }); await act('H-1', 'find_shown', {}); await act('L-1', 'find_shown', { words: 'bake' })
      await files('one on the server'); await here_('H-1', 'one on the server'); await open_('Baking list'); await open_('oven.bin'); await line('H-1', 'Baking list'); await line('H-1', 'oven.bin'); log('COPIES HERE', execFileSync('bash', ['-c', `find "${join(root, 'data')}" -name 'list.md' | wc -l; ls /tmp | grep -c brocrew-server-file || true`], { encoding: 'utf8' }).trim().replace(/\n/g, ' '))

      renameSync(progress, join(mine, 'moved.md')); await files('moved away'); await here_('L-1', 'moved away'); log('READ MOVED', await page.evaluate(() => window.api.runtime.documents().then((d) => d.length))); renameSync(join(mine, 'moved.md'), progress); await files('came back'); unlinkSync(join(mine, 'oven.zip')); await files('one deleted'); await line('L-1', 'The oven app')
      log('NETWORK GOES', sh('hit', 'network', hung)); const from = Date.now(); await files('server away'); log('READ, SERVER AWAY', await read('Baking list'), ((Date.now() - from) / 1000).toFixed(1) + 's'); await open_('Baking list'); await line('H-1', 'Baking list'); log('NETWORK BACK', sh('heal', 'network', hung)); await wait(4000)
      log('CHANGED THERE', there('printf "# Baking list\\n\\nrye, spelt\\n" > ~/w/list.md')); await until(async () => /spelt/.test(await read('Baking list')), 120); await open_('Baking list')

      const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }, ours = appDir
      await quit(); ({ app, page } = await open()); await watch(); await wait(4000); await go('L-1'); await files('opened again'); await here_('L-1', 'opened again'); await here_('L-2', 'opened again')
      if (process.env.ROUNDS !== '0') { await quit(); appDir = join(here, 'other/apps/desktop'); ({ app, page } = await open()); await wait(6000); for (const n of ['L-1', 'L-2', 'H-1']) { await go(n); await wait(1500); log('OLDER BROCREW', n, '|', (await main()).slice(-300)) } await shot('older'); await say('L-1', 'Said in the older one.'); await wait(9000); log('OLDER BROCREW ANSWERS', (await words('[data-cy=transcript]')).slice(-260)); await quit(); appDir = ours; ({ app, page } = await open()); await watch(); await wait(4000); await go('L-1'); await files('back from the older one'); await here_('L-1', 'back from the older one') }
      await end()
    }
    if (PART === 'menu') {
      // Files in the left menu: every kind of row does what it does in a conversation's Files tab, with and without a conversation open.
      const { writeFileSync, unlinkSync, existsSync } = await import('node:fs'), mine = join(root, 'bakery'), photos = join(mine, 'photos'); mkdirSync(photos, { recursive: true })
      const tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy), VIEW = '[data-cy=canonical-document-viewer]'
      const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      await app.evaluate(({ shell }) => { globalThis.walkOpened = []; shell.openPath = async (x) => { globalThis.walkOpened.push('opened ' + x); return '' }; shell.openExternal = async (x) => { globalThis.walkOpened.push('browser ' + x) }; shell.showItemInFolder = (x) => { globalThis.walkOpened.push('in its folder ' + x) } })
      const system = () => app.evaluate(() => globalThis.walkOpened.splice(0)), gone = join(mine, 'gone.md')
      const put = (name, text) => { writeFileSync(join(mine, name), text); return join(mine, name) }
      const tell = async (name, tool, args) => { await go(name); await press('[data-cy=main-tab-conversation]'); await wait(500); const count = async () => (await words('[data-cy=transcript]')).split(/DONE\. \[call: an answer\]/).length, n = await count(); await say(name, `JOB ${JSON.stringify({ tool, args })} THEN`); log('TOLD', name, tool, args.title, await until(async () => (await count()) > n, 90)) }
      try { execFileSync('ssh', ['-o', 'BatchMode=yes', hung, 'printf "# Baking list\\n\\nrye\\n" > ~/w/list.md'], { timeout: 20000 }) } catch (e) { log('SERVER FILE FAILED', String(e).slice(0, 200)) }
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto')
      for (const [target, title] of [[put('text.md', '# The plan\n\nRye and wheat.\n'), 'A text page'], [put('loaf.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')), 'A picture'], [photos, 'A folder'], [put('prices.html', '<title>Prices</title><p>Rye 3</p>'), 'A saved web page'], [put('gone.md', '# Soon gone\n'), 'A deleted file']]) await tell('L-1', 'show_to_person', { target, title })
      await tell('H-1', 'show_to_person', { target: '/home/walk/w/list.md', title: 'A server file' })
      if (process.env.SCALE === '2') {
        // Only the menu's list while the server is away, and once it is back.
        const box = '[data-cy=files-page]', pressServer = (sel = box) => page.evaluate((sel) => { const e = [...document.querySelectorAll(`${sel} [data-cy=document-row]`)].find((r) => r.innerText.includes('A server file') && r.offsetParent); if (!e) return 'no such row'; e.focus(); e.click(); return 'pressed' }, sel)
        const follow = async (when, sel = box) => { const from = Date.now(); let last = ''; log('PRESS', when, await pressServer(sel)); while (Date.now() - from < 45000) { const now = JSON.stringify({ viewer: (await textsOf(VIEW)).map((t) => t.slice(0, 200)), says: (await textsOf(`${sel} [data-cy=document-row]`)).filter((t) => t.includes('A server file')), alerts: (await textsOf(`${sel} [role=alert], ${sel} [role=status]`)).filter(Boolean) }); if (now !== last) { log('SEEN', when, `${Date.now() - from} ms`, now); last = now; await shot(`away-${when.replace(/\W+/g, '-')}-${Date.now() - from}`) } if (/unavailable|Baking list rye/.test(now) && Date.now() - from > 1500) break; await wait(150) } log('SEEN LAST', when, `${Date.now() - from} ms`) }
        const shut = async () => { log('CLOSE', await press(`${VIEW} [data-cy=close-overlay]`)); await wait(600); log('LIST THERE', await page.locator('[data-cy=document-row]').count()) }
        await press('[data-cy=rail-files]'); await wait(1500); await follow('there'); await shut()
        log('SERVER AWAY', sh('hit', 'network', hung)); await wait(1000); await follow('away'); await shut(); log('OTHER ROWS WHILE AWAY', await page.evaluate((box) => { const e = [...document.querySelectorAll(`${box} [data-cy=document-row]`)].find((r) => r.innerText.includes('A text page')); e?.click(); return Boolean(e) }, box)); await wait(1200); log('A TEXT PAGE', JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 120)))); await shut()
        log('PRESSED TWICE', await pressServer(), await wait(400), await press(`${VIEW} [data-cy=close-overlay]`)); await press('[data-cy=rail-settings]'); await wait(16000); log('LATE ANSWER OPENS ELSEWHERE', (await textsOf(VIEW)).length); await press('[data-cy=rail-files]'); await wait(1500)
        log('SERVER BACK', sh('heal', 'network', hung)); await wait(4000); await follow('back'); await shut(); await end()
      }
      const TITLES = ['A text page', 'A picture', 'A folder', 'A saved web page', 'A server file', 'A deleted file'], did = {}
      const look = async (place, enter, box) => {
        writeFileSync(gone, '# Soon gone\n'); await enter(); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await wait(1500); await shot(`menu-${place}`); did[place] = {}
        log('PLACE', place, '| selected', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[aria-current]')].map((e) => `${e.dataset.cy ?? ''} ${e.innerText.replace(/\s+/g, ' ').slice(0, 40)}`))), '| rows', JSON.stringify((await textsOf(`${box} [data-cy=document-row]`)).map((t) => t.slice(0, 120))))
        for (const title of TITLES) {
          await until(async () => (await textsOf(`${box} [data-cy=document-row]`)).some((t) => t.includes(title)), 10); if (title === 'A deleted file') unlinkSync(gone)
          const pressed = await page.evaluate(([box, title]) => { const e = [...document.querySelectorAll(`${box} [data-cy=document-row]`)].find((r) => r.innerText.includes(title) && r.offsetParent); if (!e) return 'no such row'; e.focus(); e.click(); return 'pressed' }, [box, title]); const from = Date.now()
          let view = [], sys = []; await until(async () => { sys = [...sys, ...(await system())]; view = await textsOf(VIEW); return sys.length > 0 || view.some((t) => !/Reading|Loading|Opening/.test(t)) }, 20); const took = Date.now() - from; await wait(700); sys = [...sys, ...(await system())]; view = (await textsOf(VIEW)).map((t) => t.slice(0, 220))
          const alerts = (await textsOf(`${box} [role=alert], ${box} [role=status]`)).filter(Boolean), one = JSON.stringify({ pressed, sys, view, alerts: alerts.filter((t) => !/^\d+ files?$/.test(t)) }); did[place][title] = one; await shot(`menu-${place}-${title.replace(/\W+/g, '-')}`)
          const closed = view.length ? await press(`${VIEW} [data-cy=close-overlay]`) : 'no viewer'; await wait(700)
          log('PRESS', place, '|', title, `${took} ms`, one, '| close', closed, '| viewer left', (await textsOf(VIEW)).length, '| list there', await page.locator(box).isVisible(), (await textsOf(`${box} [data-cy=document-row]`)).length, '| focus', await page.evaluate(() => `${document.activeElement?.dataset?.cy ?? document.activeElement?.tagName} ${(document.activeElement?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 40)}`))
        }
        await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await wait(1500); log('DELETED ROW LEFT AFTER A LOOK', place, (await textsOf(`${box} [data-cy=document-row]`)).some((t) => t.includes('A deleted file')))
      }
      await look('tab', async () => { await go('L-1'); await press('[data-cy=main-tab-files]') }, '[data-cy=conversation-files]')
      await look('menu-with-one', async () => { await go('L-1'); await press('[data-cy=main-tab-conversation]'); await wait(500); log('MENU', await press('[data-cy=rail-files]')) }, '[data-cy=files-page]')
      await quitAndOpen(async () => { await app.evaluate(({ shell }) => { globalThis.walkOpened = []; shell.openPath = async (x) => { globalThis.walkOpened.push('opened ' + x); return '' }; shell.showItemInFolder = (x) => { globalThis.walkOpened.push('in its folder ' + x) } }) })
      await look('menu-with-none', async () => { page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); log('NEW PAGE', await press('[data-cy=new-conversation]')); await wait(900); log('BEFORE', (await words('main')).slice(0, 120)); log('MENU', await press('[data-cy=rail-files]')) }, '[data-cy=files-page]')
      for (const place of ['menu-with-one', 'menu-with-none']) for (const title of TITLES) log('SAME AS IN THE TAB', place, '|', title, did[place][title] === did.tab[title])
      log('OUT OF THE PAGE', await go('L-1'), await page.locator('[data-cy=files-page]').count(), await page.locator('[data-cy=transcript]').count()); log('ERRORS', errors.length, JSON.stringify([...new Set(errors)])); await end()
    }
    if (PART === 'savedpage') {
      // A saved web page on a server, with a style and a picture beside it: drawn in the preview, its source, and the server away and back.
      const ssh = (cmd) => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, cmd], { encoding: 'utf8', timeout: 20000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } }
      const b64 = (t) => Buffer.from(t).toString('base64'), VIEW = '[data-cy=canonical-document-viewer]', tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy)
      const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 240)) })
      const home = `<!doctype html><html><head><meta charset="utf-8"><title>The bakery</title><link rel="stylesheet" href="look/own.css"><link rel="stylesheet" href="../look/style.css"></head><body><h1>The bakery</h1><p>Rye 3, wheat 2.</p><img src="shop.png" alt="The shop"><p>${Array.from({ length: 20 }, (_, n) => `<img class="small" src="photos/p${n + 1}.png" alt="${n + 1}">`).join('')}</p><p><a href="other.html">Another page</a></p></body></html>`
      log('THERE', ssh(`mkdir -p ~/w/look ~/w/site/look; echo ${b64('h1 { color: rgb(255, 180, 0) } img { width: 240px } img.small { width: 40px; margin: 2px }')} | base64 -d > ~/w/site/look/own.css; echo '<h1>Another page</h1>' > ~/w/site/other.html; echo ${b64(home)} | base64 -d > ~/w/site/home.html; echo ${b64('body { background: rgb(20, 90, 60); font-family: serif }')} | base64 -d > ~/w/look/style.css; echo iVBORw0KGgoAAAANSUhEUgAAADwAAAAoCAIAAAAt2Q6oAAAAQUlEQVR4nO3OAQkAIBAAsY/z/VMYyxieMFiAzdn9zjwfSIdJS0sHSEtLB0hLSwdIS0sHSEtLB0hLSwdIS0sHfJm+nAtBl4pXztYAAAAASUVORK5CYII= | base64 -d > ~/w/site/shop.png; mkdir -p ~/w/site/photos; for n in $(seq 1 20); do cp ~/w/site/shop.png ~/w/site/photos/p$n.png; done; ls -R ~/w | tr '\\n' ' '`))
      await app.evaluate(({ shell }) => { globalThis.walkOpened = []; shell.openPath = async (x) => { globalThis.walkOpened.push('opened ' + x); return '' }; shell.openExternal = async (x) => { globalThis.walkOpened.push('browser ' + x) } }); const system = () => app.evaluate(() => globalThis.walkOpened.splice(0))
      await go('H-1'); await say('H-1', `JOB ${JSON.stringify({ tool: 'show_to_person', args: { target: '/home/walk/w/site/home.html' } })} THEN`); log('SHOWN', await until(async () => /DONE\. \[call: an answer\]/.test(await words('[data-cy=transcript]')), 90)); await wait(1500)
      const row = async (when) => log('ROW', when, JSON.stringify(await textsOf('[data-cy=shown-file]')), JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=shown-file] button, [data-cy=shown-file] a')].filter((e) => e.offsetParent).map((e) => `${e.dataset.cy ?? 'title'}: ${e.innerText.trim()}`))))
      const drawn = async (when) => { const f = page.frames().filter((one) => one !== page.mainFrame()); log('FRAMES', when, JSON.stringify(f.map((one) => one.url().replace(/[0-9a-f]{12,}/g, '…')))); for (const one of f) log('DRAWN', when, JSON.stringify(await Promise.race([one.evaluate(() => ({ title: document.title, background: getComputedStyle(document.body).backgroundColor, heading: getComputedStyle(document.querySelector('h1')).color, picture: [...document.images].map((i) => `${i.complete} ${i.naturalWidth}x${i.naturalHeight}`) })).catch((e) => String(e).slice(0, 160)), wait(5000).then(() => 'no answer from the page')]))) }
      const pressOpen = async (when, sel = '[data-cy=shown-file-open]') => { const from = Date.now(); log('PRESS', when, await press(sel)); for (const at of [300, 2500, 9000]) { await wait(Math.max(0, at - (Date.now() - from))); log('AFTER', when, `${at} ms`, 'viewer', JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 240))), 'row', JSON.stringify(await textsOf('[data-cy=shown-file]')), 'system', JSON.stringify(await system())); if ((await page.locator('[data-cy=saved-page]').count()) && at >= 2500) break } }
      // From the press on: how many of the page's pictures have been drawn, whenever that number changes, for a minute at most.
      const pictures = async (when, from) => { let last = '', all = false; while (Date.now() - from < 60000 && !all) { const f = page.frames().find((one) => one !== page.mainFrame()); const now = f ? await Promise.race([f.evaluate(() => { const i = [...document.images]; return `${i.filter((x) => x.complete && x.naturalWidth > 0).length} of ${i.length} there, ${i.filter((x) => x.complete && x.naturalWidth === 0).length} failed: ${i.filter((x) => x.complete && x.naturalWidth === 0).map((x) => x.alt).join(' ')}` }).catch((e) => 'page: ' + String(e).slice(0, 80)), wait(3000).then(() => 'no answer from the page')]) : 'no page yet'; if (now !== last) { log('PICTURES', when, `${Date.now() - from} ms`, now); last = now } all = /^21 of 21/.test(now) || /^(\d+) of 21 there, (\d+) failed/.test(now) && Number(RegExp.$1) + Number(RegExp.$2) === 21; await wait(100) } log('PICTURES DONE', when, `${Date.now() - from} ms`, last) }
      const shut = async () => { log('CLOSE', await press(`${VIEW} [data-cy=close-overlay]`)); await wait(600) }
      if (process.env.SCALE === '5') { log('SLOW', sh('slow', hung, '100')); for (let n = 1; n <= 5; n++) { const from = Date.now(); await press('[data-cy=shown-file-open]'); await pictures(`far ${n}`, from); await shut() } log('SSH ON THE SERVER', sh('turned-away', hung)); await end() }
      await row('shown'); await shot('saved-row'); { const from = Date.now(); log('PRESS', 'there', await press('[data-cy=shown-file-open]')); await pictures('there', from); log('SYSTEM', JSON.stringify(await system())) } await wait(800); await drawn('there'); await shot('saved-page')
      { const f = page.frames().find((one) => one !== page.mainFrame()); log('LINK', f ? await f.click('a', { timeout: 5000 }).then(() => 'pressed', (e) => String(e).slice(0, 160)) : 'no page'); await wait(1500); await drawn('after the link'); log('SYSTEM AFTER THE LINK', JSON.stringify(await system())) }
      log('RAW', await press(`${VIEW} [data-cy=doc-view-raw]`)); await wait(900); log('SOURCE', JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 420)))); log('PRESSES IN THE VIEWER', JSON.stringify(await page.evaluate((v) => [...document.querySelectorAll(`${v} button`)].filter((e) => e.offsetParent).map((e) => `${e.dataset.cy ?? ''} ${e.ariaLabel ?? e.innerText}`.trim()), VIEW))); await shot('saved-raw'); await shut()
      // Ten times in a row: how many of the pictures are missing each time, and what the server's own ssh says of turned-away connections.
      for (let n = 1; n <= 10; n++) { const from = Date.now(); await press('[data-cy=shown-file-open]'); await pictures(`again ${n}`, from); await shut() }
      log('SSH ON THE SERVER', sh('turned-away', hung))
      log('SERVER AWAY', sh('hit', 'network', hung)); await wait(1000); await pressOpen('away'); await until(async () => (await page.locator('[data-cy=shown-file-again]').count()) > 0, 60); await row('away'); log('VIEWER WHILE AWAY', (await textsOf(VIEW)).length); await shot('saved-away')
      log('SERVER BACK', sh('heal', 'network', hung)); await wait(4000); await pressOpen('try again', '[data-cy=shown-file-again]'); await until(async () => (await page.locator('[data-cy=saved-page]').count()) > 0, 60); await pictures('back', Date.now()); await drawn('back'); await row('back'); await shot('saved-back'); await shut()
      log('ERRORS', errors.length, JSON.stringify([...new Set(errors)].slice(0, 12))); await end()
    }
    if (PART === 'links') {
      // A page on a server whose links lead to another page there, to one that is missing and to a text; and the server away.
      const ssh = (cmd) => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, cmd], { encoding: 'utf8', timeout: 20000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } }
      const b64 = (t) => Buffer.from(t).toString('base64'), VIEW = '[data-cy=canonical-document-viewer]', tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy)
      const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 240)) })
      const html = (name, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title><link rel="stylesheet" href="look/style.css"></head><body><h1>${name}</h1><img src="shop.png" alt="shop">${body}</body></html>`
      const put = { 'report.html': html('The report', '<p><a id="week" href="week%202.html">Week 2</a> <a id="gone" href="gone.html">Gone</a> <a id="notes" href="notes.md">Notes</a> <a id="tab" target="_blank" href="week%202.html">Week 2 in a new tab</a></p>'), 'week 2.html': html('Week 2', '<p><a id="back" href="report.html">Back to the report</a></p>'), 'notes.md': '# Notes\n' }
      log('THERE', ssh(`mkdir -p ~/w/site/look; cd ~/w/site; ${Object.entries(put).map(([n, t]) => `echo ${b64(t)} | base64 -d > "${n}"`).join('; ')}; echo ${b64('body { background: rgb(20, 90, 60) } h1 { color: rgb(255, 180, 0) } img { width: 240px }')} | base64 -d > look/style.css; echo iVBORw0KGgoAAAANSUhEUgAAADwAAAAoCAIAAAAt2Q6oAAAAQUlEQVR4nO3OAQkAIBAAsY/z/VMYyxieMFiAzdn9zjwfSIdJS0sHSEtLB0hLSwdIS0sHSEtLB0hLSwdIS0sHfJm+nAtBl4pXztYAAAAASUVORK5CYII= | base64 -d > shop.png; ls | tr '\\n' '|'`))
      await app.evaluate(({ shell }) => { globalThis.walkOpened = []; shell.openPath = async (x) => { globalThis.walkOpened.push('opened ' + x); return '' }; shell.openExternal = async (x) => { globalThis.walkOpened.push('browser ' + x) } }); const system = () => app.evaluate(() => globalThis.walkOpened.splice(0))
      await go('H-1'); await say('H-1', `JOB ${JSON.stringify({ tool: 'show_to_person', args: { target: '/home/walk/w/site/report.html' } })} THEN`); log('SHOWN', await until(async () => /DONE\. \[call: an answer\]/.test(await words('[data-cy=transcript]')), 90)); await wait(1200)
      const frame = () => page.frames().find((one) => one !== page.mainFrame())
      const inside = async () => { const f = frame(); return f ? Promise.race([f.evaluate(() => ({ heading: document.querySelector('h1')?.innerText ?? null, text: document.body?.innerText.replace(/\s+/g, ' ').slice(0, 90) ?? '', background: document.body && getComputedStyle(document.body).backgroundColor, pictures: [...document.images].map((i) => `${i.complete} ${i.naturalWidth}`) })).catch((e) => ({ heading: 'no answer: ' + String(e).slice(0, 60) })), wait(3000).then(() => ({ heading: 'no answer in 3 s' }))]) : { heading: 'no page' } }
      const state = async (when, from) => log('STATE', when, from ? `${Date.now() - from} ms` : '', JSON.stringify(await inside()), '| url', frame()?.url().split('/').pop(), '| viewer', JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 120))), '| raw', await page.locator(`${VIEW} [data-cy=doc-view-raw]`).count(), '| system', JSON.stringify(await system()))
      const open_ = async (when) => { const from = Date.now(); log('PREVIEW', when, await press('[data-cy=shown-file-open]')); await until(async () => /report|Week/i.test((await inside()).heading ?? ''), 20); await wait(900); await state(when, from) }
      const follow = async (when, id, want, seconds) => { const from = Date.now(); log('LINK', when, await frame()?.click(`#${id}`, { timeout: 4000 }).then(() => 'pressed', (e) => String(e).slice(0, 120))); if (want) log('CAME', when, await until(async () => (await inside()).heading === want, seconds)); else for (const at of seconds) { await wait(Math.max(0, at * 1000 - (Date.now() - from))); await state(`${when} after ${at} s`) } await wait(700); await state(when, from); await shot(`links-${when.replace(/\W+/g, '-')}`) }
      const shut = async () => { log('CLOSE', await press(`${VIEW} [data-cy=close-overlay]`)); await wait(600) }
      await open_('the report'); await shot('links-report'); await follow('week 2', 'week', 'Week 2', 15); await follow('back', 'back', 'The report', 15); await follow('gone', 'gone', null, [1, 4]); await shut(); await open_('opened after gone'); await follow('notes', 'notes', null, [1, 3])
      const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length); log('WINDOWS', await windows()); await follow('new tab', 'tab', null, [1, 4]); log('WINDOWS AFTER THE NEW TAB', await windows())
      await shut(); await open_('opened again'); await follow('week 2 again', 'week', 'Week 2', 15); await shut(); await open_('opened once more'); log('SERVER AWAY', sh('hit', 'network', hung)); await wait(800); await follow('week 2 while away', 'week', null, [1, 5, 11, 16]); await shut(); log('SERVER BACK', sh('heal', 'network', hung)); await wait(3000); await open_('once back'); await follow('week 2 once back', 'week', 'Week 2', 20)
      log('ERRORS', errors.length, JSON.stringify([...new Set(errors)].slice(0, 8))); await end()
    }
    if (PART === 'phone') {
      // Files on a server, opened from the phone page in a browser at phone size: each kind, too large, not readable, gone, and the server away and back.
      const { chromium } = await import('playwright'), { readFileSync, readdirSync } = await import('node:fs'), { networkInterfaces } = await import('node:os'), tidy = (t) => t.replace(/\s+/g, ' ').trim(), MARK = 'spelt-and-rye-7731'
      const ssh = (cmd, input) => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, cmd], { input, encoding: 'utf8', timeout: 60000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } }
      const pdf = Buffer.from(await app.evaluate(async ({ BrowserWindow }) => { const w = new BrowserWindow({ show: false }); await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<h1>Price list</h1><p>Rye 3.20</p>')); const b = await w.webContents.printToPDF({ pageSize: 'A4' }); w.destroy(); return b.toString('base64') }), 'base64')
      log('THERE', ssh(`mkdir -p ~/w/phone; cd ~/w/phone; printf 'one ${MARK}\n<b>two</b>\n' > notes.txt; printf '# The report\n\nWords ${MARK} in **bold**.\n\n| Bread | Price |\n|---|---|\n| Rye | 3 |\n' > report.md; echo '<!doctype html><title>Shop</title><style>h1{color:rgb(20,90,60)}</style><h1>The shop</h1><p>${MARK}</p><img src=loaf.png>' > page.html; echo iVBORw0KGgoAAAANSUhEUgAAADwAAAAoCAIAAAAt2Q6oAAAAQUlEQVR4nO3OAQkAIBAAsY/z/VMYyxieMFiAzdn9zjwfSIdJS0sHSEtLB0hLSwdIS0sHSEtLB0hLSwdIS0sHfJm+nAtBl4pXztYAAAAASUVORK5CYII= | base64 -d > loaf.png; head -c 41943040 /dev/zero | tr '\\0' 'a' > large.txt; head -c 300 /dev/urandom > oven.bin; echo secret > closed.txt; chmod 000 closed.txt; echo soon > leaves.txt`), '|', ssh('cat > ~/w/phone/prices.pdf; ls -l ~/w/phone', pdf))
      await go('H-1'); await say('H-1', 'Where are the files for the phone?'); log('SAID', await until(async () => /leaves\.txt/.test(await words('[data-cy=transcript] > :last-child')) || (await page.locator('[data-cy=transcript] [data-cy=message-path]').count()) > 5, 60)); log('IN THE WINDOW', await page.locator('[data-cy=transcript] [data-cy=message-path]').count(), 'files can be opened')
      log('SETTINGS', await press('[data-cy=rail-settings]')); await wait(1200); log('GENERAL', await page.evaluate(() => { const e = [...document.querySelectorAll('button, [role=tab], a')].find((b) => b.innerText.trim() === 'General' && b.offsetParent); e?.click(); return e ? 'pressed' : 'none' })); await wait(1200); log('CARD', await words('[data-cy=phone-access]').catch(() => 'no card')); log('SHOW QR', await press('[data-cy=phone-access-button]')); log('QR', await until(async () => (await page.locator('[data-cy=phone-access-qr]').count()) > 0, 20)); await shot('phone-qr')
      log('COPY', await press('[data-cy=phone-access-copy]')); await wait(500); const link = await app.evaluate(({ clipboard }) => clipboard.readText()); log('ADDRESS', link.replace(/#.*/, '#…'), JSON.stringify(Object.entries(networkInterfaces()).map(([n, a]) => `${n} ${a.find((x) => x.family === 'IPv4')?.address}`)))
      const browser = await chromium.launch({ channel: 'chrome' }), phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), tab = await phone.newPage(), errors = []; tab.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      const see = async (p, name) => p.screenshot({ path: join(shots, `phone-${name}.png`), timeout: 10000 }).catch((e) => log('NO PICTURE', name, String(e).slice(0, 80)))
      await tab.goto(link); await wait(3000); log('PHONE', tidy(await tab.locator('body').innerText()).slice(0, 200)); await tab.getByRole('button', { name: 'Conversations', exact: true }).tap(); await wait(1500); await see(tab, 'conversations')
      const row = tab.locator(`[data-screen=conversations] [data-cy="open-session-${conv['H-1']}"]`).first(); log('ROW', await row.innerText().then(tidy, (e) => String(e).slice(0, 120))); await row.tap().catch((e) => log('ROW NOT PRESSED', String(e).slice(0, 200)))
      const files = tab.locator('[data-screen=conversation] [data-cy=message-path]'); log('FILES ON THE PHONE', await until(async () => (await files.count()) > 5, 30), JSON.stringify(await tab.locator('[data-screen=conversation] [data-cy=message-path-text]').allInnerTexts()), 'can be opened', await files.count()); await see(tab, 'conversation')
      const came = () => Number(readFileSync('/sys/class/net/docker0/statistics/rx_bytes', 'utf8')), copies = () => { const tmp = readdirSync(tmpdir()).filter((n) => n.startsWith('brocrew-server-file-')).length; let left = ''; try { left = execFileSync('grep', ['-rlaF', MARK, root, ...readdirSync(tmpdir()).filter((n) => /brocrew|brobot/i.test(n)).map((n) => join(tmpdir(), n))], { encoding: 'utf8', timeout: 60000 }).trim() } catch (e) { left = e.status === 1 ? '' : String(e.stdout || e).slice(0, 200) } return `${tmp} in the temporary folder, the file's words in: ${left.replaceAll(root, '…').replace(/\n/g, ' , ') || 'nothing'}` }
      const named = (name) => tab.locator(`[data-screen=conversation] [data-cy=message-path][data-message-path$="/${name}"]`).last(), shownRow = (title) => tab.locator('[data-screen=conversation] [data-cy=shown-file]', { hasText: title }).last()
      const open_ = async (when, name, seconds = 40, button = named(name)) => {
        const from = Date.now(), had = came(), before = new Set(phone.pages()); let answer, asked
        const ask = (r) => { if (new URL(r.url()).pathname === '/file') asked = Date.now() - from }; phone.on('request', ask)
        const hear = (r) => { if (new URL(r.url()).pathname === '/file') answer = `${r.status()} ${r.headers()['content-type'] ?? ''}` }; phone.on('response', hear)
        const pressed = await button.tap({ timeout: 5000 }).then(() => 'pressed', (e) => String(e).slice(0, 140)); let fresh, told = ''; for (let i = 0; i < seconds * 10 && !fresh; i++) { await wait(100); fresh = phone.pages().find((p) => !before.has(p)); if (i % 10 === 9) { const said = (await tab.locator('[data-cy=message-path-failure], .phone-notice, .phone-stale').allInnerTexts()).map(tidy).filter(Boolean).join(' / '); if (said && said !== told) { told = said; log('SAID ON THE PAGE', when, name, `${Date.now() - from} ms`, said) } if (said && !asked) break } }
        phone.off('request', ask); if (!fresh) { log('OPEN', when, name, pressed, '| no tab after', Date.now() - from, 'ms | asked after', asked, '|', JSON.stringify((await tab.locator('[data-cy=message-path-failure], [data-screen=conversation] [role=status], .phone-notice').allInnerTexts()).map(tidy).filter(Boolean)), '| came from the server', came() - had, 'bytes'); await see(tab, `${when}-${name}`); phone.off('response', hear); return }
        const quick = () => Promise.race([fresh.evaluate(() => `${document.title} | ${(document.body?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 70)}`).catch(() => 'between pages'), wait(1500).then(() => 'no answer')]); let last = ''
        // While the next page is on its way the browser itself is asked, past Playwright's own waiting: what the tab holds, and its picture.
        if (/away/.test(when)) { const { writeFileSync } = await import('node:fs'); const cdp = await phone.newCDPSession(fresh).catch((e) => log('NO SESSION', String(e).slice(0, 100))); const within = (p, ms) => Promise.race([p.catch((e) => ({ failed: String(e).slice(0, 100) })), wait(ms).then(() => ({ failed: `nothing in ${ms} ms` }))])
          if (cdp) for (const at of [600, 1200, 4000, 8000]) { await wait(Math.max(0, at - (Date.now() - from))); const asked_ = Date.now() - from, said = await within(cdp.send('Runtime.evaluate', { expression: 'JSON.stringify([document.title, document.body && document.body.innerText.trim().slice(0, 60), document.readyState, performance.getEntriesByType("paint").map((x) => x.name + " " + Math.round(x.startTime))])', returnByValue: true }), 900), pic = await within(cdp.send('Page.captureScreenshot', { format: 'png' }), 1500); log('DURING THE WAIT', when, name, `${asked_} ms`, said.result?.value ?? JSON.stringify(said).slice(0, 160), '| picture', pic.data ? `${pic.data.length} characters` : pic.failed); if (pic.data) writeFileSync(join(shots, `phone-${when}-${at}ms.png`), Buffer.from(pic.data, 'base64')) } }
        for (const end = from + seconds * 1000; Date.now() < end; ) { const now = await quick(); if (now !== last) { log('TAB SHOWS', when, name, `${Date.now() - from} ms`, JSON.stringify(now), answer ?? 'no answer yet'); last = now; if (/Opening/.test(now)) await see(fresh, `${when}-${name}-opening`) } if (answer && !/Opening|between pages|no answer/.test(now)) break; await wait(100) } const took = Date.now() - from; await fresh.waitForLoadState('load', { timeout: 15000 }).catch(() => {}); await wait(900)
        const what = await Promise.race([fresh.evaluate(() => ({ title: document.title, says: document.body?.innerText.replace(/\s+/g, ' ').trim().slice(0, 160), heading: document.querySelector('h1')?.innerText, table: document.querySelectorAll('table').length, bold: document.querySelectorAll('strong').length, colour: document.querySelector('h1') && getComputedStyle(document.querySelector('h1')).color, pictures: [...document.images].map((i) => i.naturalWidth), wide: document.documentElement.scrollWidth })).catch((e) => String(e).slice(0, 120)), wait(5000).then(() => 'no answer')])
        log('OPEN', when, name, pressed, `| asked after ${asked} ms, answered after ${took} ms`, answer ?? 'NO ANSWER', '|', JSON.stringify(what), '| came from the server', came() - had, 'bytes'); await see(fresh, `${when}-${name}`); const steps = await Promise.race([fresh.evaluate(() => history.length).catch(() => '?'), wait(1500).then(() => '?')]), went = await fresh.goBack({ timeout: 4000 }).then((x) => (x ? 'to another page' : 'nowhere, it is the first page of its tab'), (e) => String(e).slice(0, 80)); log('BACK ONCE', when, name, 'pages in the tab', steps, '|', went, '|', fresh.isClosed() ? 'tab closed' : JSON.stringify(await quick())); await fresh.close().catch(() => {}); log('THE FIRST TAB SHOWS', tidy(await tab.locator('[data-screen=conversation]').innerText().catch(() => 'no conversation')).slice(0, 60)); phone.off('response', hear); await wait(400)
      }
      for (const name of ['notes.txt', 'report.md', 'page.html', 'loaf.png', 'prices.pdf']) { await open_('near', name); log('LEFT IN BROCREW', name, copies()) }
      await open_('too large', 'large.txt'); await open_('no way to show', 'oven.bin'); await open_('not readable', 'closed.txt'); log('REMOVED', ssh('rm ~/w/phone/leaves.txt; echo ok')); await open_('gone', 'leaves.txt')
      // The same files shown by the agent: opened from their rows under the answer.
      await go('H-1'); await say('H-1', `MANY ${JSON.stringify([['report.md', 'The shown report'], ['loaf.png', 'The shown picture'], ['large.txt', 'The shown large text'], ['closed.txt', 'The shown closed one'], ['prices.pdf', 'The shown prices']].map(([f, title]) => ({ tool: 'show_to_person', args: { target: `/home/walk/w/phone/${f}`, title } })))} THEN`); log('SHOWN', await until(async () => /ALL 5 DONE/.test(await words('[data-cy=transcript]')), 90)); await wait(2500)
      for (const [f, title] of [['report.md', 'The shown report'], ['loaf.png', 'The shown picture'], ['large.txt', 'The shown large text'], ['closed.txt', 'The shown closed one'], ['prices.pdf', 'The shown prices']]) { const row = shownRow(title), b = row.locator('button').first(); log('ROW ON THE PHONE', title, JSON.stringify(await row.innerText({ timeout: 5000 }).then(tidy, () => 'no row')), 'buttons', await row.locator('button').count()); if (await b.count()) { await open_('from its row', f, 40, b); log('ROW AFTERWARDS', title, JSON.stringify(await row.innerText().then(tidy, () => 'no row'))) } }
      log('LEFT IN BROCREW', 'after the rows', copies())
      log('NOT PAIRED', await fetch(new URL(`/file?${new URLSearchParams({ conversation: conv['H-1'], path: '/home/walk/w/phone/notes.txt' })}`, link)).then((r) => r.status, (e) => String(e)))
      log('SERVER AWAY', sh('hit', 'network', hung)); await wait(1000); await open_('away', 'notes.txt', 120); await open_('away a second time', 'report.md', 120); await wait(40000); await open_('away for a while', 'notes.txt', 120); log('SERVER BACK', sh('heal', 'network', hung)); await wait(8000); await open_('back', 'notes.txt', 60); await open_('back', 'report.md', 60)
      log('LEFT IN BROCREW', 'at the end', copies()); log('FILES IN THE MENU', await page.evaluate(() => { document.querySelector('[data-cy=rail-files]')?.click(); return new Promise((r) => setTimeout(() => r(document.querySelectorAll('[data-cy=files-page] [data-cy=document-row]').length), 2000)) })); log('ERRORS', errors.length, JSON.stringify(errors)); await browser.close(); await end()
    }
    if (PART === 'tasks') {
      // The Tasks tab and the cards under Work, with a giver and a taker on a server and a taker on this computer.
      const tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy).filter(Boolean), errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await begin('H-2', H, 'Second one there: hello.', 'choose-auto')
      const label = async (n) => page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv[n]), at = {}; for (const n of ['H-1', 'L-1', 'H-2']) at[n] = await label(n); log('LABELS', JSON.stringify(at))
      const give = async (from, to, title) => { await go(from); await say(from, `JOB ${JSON.stringify({ tool: 'give_work', args: { profile: 'brobot', to: at[to], title, brief: `${title}, please.`, definition_of_done: 'It is done.' } })} THEN`); log('GIVEN', title, await until(async () => new RegExp(`DONE\\. \\[call: an answer\\].*${title}`).test(await words('[data-cy=transcript]')) || /DONE\. \[call: an answer\]/.test((await textsOf('[data-cy=transcript]')).at(-1)?.slice(-700) ?? ''), 60), (await textsOf('[data-cy=transcript]')).at(-1)?.slice(-260)) }
      await give('H-1', 'L-1', 'Count the spoons'); await give('H-1', 'H-2', 'Weigh the flour'); await wait(3000); await give('H-2', 'L-1', 'Buy more rye'); await wait(2500)
      const where = async () => (await page.locator('[data-cy=session-title], main h1, main h2').first().innerText().catch(() => '?')).trim().slice(0, 60)
      const tree = async (when) => { log('TREE', when, JSON.stringify((await textsOf('[data-cy=task-tree]')).map((t) => t.slice(0, 700)))); await shot(`tasks-${when.replace(/\W+/g, '-')}`) }
      await go('H-1'); log('TASKS TAB', await press('[data-cy=main-tab-tasks]')); await wait(1500); await tree('first look')
      log('ARROW', await press('[data-cy=task-tree-arrow]')); await wait(1200); await tree('opened under the flour')
      const pressRow = (box, title) => page.evaluate(([box, title]) => { const b = [...document.querySelectorAll(`${box} [data-cy=work-row-open]`)].find((e) => e.offsetParent && e.closest('.row')?.innerText.includes(title)); if (!b) return 'none'; b.click(); return b.ariaLabel ?? b.getAttribute('aria-label') }, [box, title]), shownId = async () => { const t = (await textsOf('[data-cy=transcript]')).at(-1) ?? ''; return /Local one: hello/.test(t) ? 'L-1' : /Second one there: hello/.test(t) ? 'H-2' : t ? 'H-1' : 'no transcript' }, who = (id) => id
      for (const title of ['Count the spoons', 'Weigh the flour', 'Buy more rye']) { await go('H-1'); await press('[data-cy=main-tab-tasks]'); await wait(1200); if (!(await textsOf('[data-cy=task-tree]')).join(' ').includes(title)) await press('[data-cy=task-tree-arrow][aria-expanded=false]'); await wait(900); log('ROW PRESSED', title, await pressRow('[data-cy=task-tree]', title)); await wait(1500); log('ON TAB', JSON.stringify(await textsOf('[data-cy^=main-tab-][aria-selected=true]'))); await press('[data-cy=main-tab-conversation]'); await wait(600); log('OPENED', title, who(await shownId()), '|', await where()) }
      for (const [title, tab] of [['Count the spoons', 'graph'], ['Weigh the flour', 'tasks'], ['Count the spoons', 'files'], ['Weigh the flour', 'conversation']]) { await go('H-1'); await press(`[data-cy=main-tab-${tab}]`); log('FROM TAB', tab); if (!(await page.locator('[data-cy=session-drawer]').first().isVisible().catch(() => false))) await press('[data-cy=toggle-session-panel]'); await press('[data-cy=drawer-tab-work]'); await wait(1200); if (tab === 'graph') { log('WORK', JSON.stringify((await textsOf('[data-cy=session-work]')).map((t) => t.slice(0, 500)))); await shot('tasks-work') } log('CARD PRESSED', title, await pressRow('[data-cy=session-work]', title)); await wait(1500); log('ON TAB', JSON.stringify(await textsOf('[data-cy^=main-tab-][aria-selected=true]'))); await press('[data-cy=main-tab-conversation]'); await wait(600); log('OPENED', title, who(await shownId()), '|', await where()) }
      await go('L-1'); await press('[data-cy=main-tab-tasks]'); await wait(1500); await tree('of the taker')
      await say('L-1', `JOB ${JSON.stringify({ tool: 'list_tasks', args: {} })} THEN`).catch(() => {}); await wait(6000)
      log('SERVER AWAY', sh('hit', 'network', hung)); await wait(1500); await go('H-1'); await press('[data-cy=main-tab-tasks]'); await wait(2000); await tree('server away'); log('ROW PRESSED', 'away', await pressRow('[data-cy=task-tree]', 'Count the spoons')); await wait(1500); await press('[data-cy=main-tab-conversation]'); await wait(600); log('OPENED', 'away', who(await shownId())); log('SERVER BACK', sh('heal', 'network', hung)); await wait(3000)
      log('ERRORS', errors.length, JSON.stringify(errors)); await end()
    }
    if (PART === 'row') {
      // The rows of the left menu for conversations on a server: waiting, idle, working, and with the server away.
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await begin('H-2', H, 'Idle one there: hello.', 'choose-auto'); await begin('H-3', H, 'Working one there: hello.', 'choose-auto')
      const label = async (n) => page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv[n])
      const rows = async (when) => {
        for (const n of ['H-1', 'H-2', 'H-3', 'L-1']) log('ROW', when, n, JSON.stringify(await page.evaluate((id) => { const b = document.querySelector(`[data-cy="open-session-${id}"]`), li = b?.closest('li') ?? b, line = li?.querySelector('small[id*="-state-"]') ?? li?.querySelector('small'); if (!line) return 'no line'; const w = (e) => Math.round(e.getBoundingClientRect().width), end = line.getBoundingClientRect().right
          const leaves = [...line.querySelectorAll('span, time')].filter((e) => ![...e.children].some((c) => c.innerText?.trim()) && e.innerText.trim()).map((e) => { let cut = e; while (cut !== line && getComputedStyle(cut).textOverflow !== 'ellipsis') cut = cut.parentElement; return `${e.innerText.trim().slice(0, 44)}: ${w(e)} px${cut.scrollWidth > cut.clientWidth + 1 ? `, cut with ${getComputedStyle(cut).textOverflow}` : ''}${e.getBoundingClientRect().right > end + 1 ? ', beyond the line' : ''}` })
          return { standing: line.dataset.standing, line: w(line), over: line.scrollWidth - line.clientWidth, title: line.title, parts: leaves } }, conv[n])))
        const box = await page.evaluate((id) => { const b = document.querySelector(`[data-cy="open-session-${id}"]`)?.closest('nav, aside')?.getBoundingClientRect(); return b && { x: b.x, y: b.y, width: b.width, height: b.height } }, conv['H-1']); log('MENU', when, box && Math.round(box.width)); await page.screenshot({ path: join(shots, `row-${when.replace(/\W+/g, '-')}.png`), ...(box ? { clip: { x: Math.max(0, box.x), y: Math.max(0, box.y + box.height / 2 - 60), width: Math.min(box.width, 420), height: Math.min(330, box.height / 2 + 60) } } : {}) }).catch((e) => log('NO PICTURE', String(e).slice(0, 100)))
      }
      await go('L-1'); await rows('all idle'); const to = await label('L-1')
      await go('H-1'); await say('H-1', `JOB ${JSON.stringify({ tool: 'give_work', args: { profile: 'brobot', to, title: 'Count the spoons', brief: 'Count them, please.', definition_of_done: 'It is done.' } })} THEN`); log('GIVEN', await until(async () => /DONE\. \[call: an answer\]/.test(await words('[data-cy=transcript]')), 60)); await wait(3000)
      await go('H-3'); await say('H-3', 'A slow 400 one, please.'); await wait(4000); await go('L-1'); await rows('waiting idle working')
      await go('H-1'); await wait(500); await rows('waiting one chosen'); log('SERVER AWAY', sh('hit', 'network', hung)); await go('L-1'); for (const at of [5, 30, 75]) { await wait(at === 5 ? 5000 : at === 30 ? 25000 : 45000); await rows(`server away ${at} s`) }
      log('SERVER BACK', sh('heal', 'network', hung)); await wait(20000); await rows('server back'); await end()
    }
    if (PART === 'names') {
      // The conversation's name in the Files page, in the Files tab, in Back and Forward and in the left menu: before and after it is renamed, near and with its server away.
      const { writeFileSync } = await import('node:fs'), tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy).filter(Boolean), errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      const ssh = (cmd) => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, cmd], { encoding: 'utf8', timeout: 20000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } }
      const mine = join(root, 'bakery.md'); writeFileSync(mine, '# Bakery\n'); log('THERE', ssh('echo "# There" > ~/w/there.md; ls ~/w'))
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); const shownFile = async (name, target, title) => { await go(name); await say(name, `JOB ${JSON.stringify({ tool: 'show_to_person', args: { target, title } })} THEN`); log('SHOWN', name, await until(async () => (await textsOf('[data-cy=shown-file]')).some((t) => t.includes(title)), 60)); await wait(1200) }
      await shownFile('L-1', mine, 'Bread here'); await shownFile('H-1', '/home/walk/w/there.md', 'Bread there')
      const arrows = () => page.evaluate(() => ['nav-back', 'nav-forward'].map((c) => document.querySelector(`[data-cy=${c}]`)?.title ?? 'none'))
      // Every change of the names in the list from the press on, so that a name that comes late or changes is seen.
      const look = async (when) => {
        await go('L-1'); await go('H-1'); await wait(500); log('ARROWS', when, 'in the second', JSON.stringify(await arrows()))
        await page.evaluate(() => { const said = (window.walkNames = []), from = performance.now(); let last = ''; window.walkTick = setInterval(() => { const now = JSON.stringify([...document.querySelectorAll('[data-cy=files-page] [data-cy=document-row]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim())); if (now !== last) said.push(`${Math.round(performance.now() - from)} ms ${now}`); last = now }, 15); document.querySelector('[data-cy=rail-files]').click() }); await wait(2500)
        for (const line of await page.evaluate(() => { clearInterval(window.walkTick); return window.walkNames })) log('FILES', when, line); log('ARROWS', when, 'in Files', JSON.stringify(await arrows())); await shot(`names-${when.replace(/\W+/g, '-')}`)
        log('BACK', when, await press('[data-cy=nav-back]')); await wait(900); log('AFTER BACK', when, (await main()).slice(0, 60), JSON.stringify(await arrows())); await press('[data-cy=main-tab-files]'); await wait(900); log('FILES TAB', when, JSON.stringify(await textsOf('[data-cy=conversation-files] [data-cy=document-row]'))); await press('[data-cy=main-tab-conversation]')
        log('MENU', when, JSON.stringify(await page.evaluate((ids) => ids.map((id) => document.querySelector(`[data-cy="open-session-${id}"]`)?.innerText.split('\n')[0]), [conv['L-1'], conv['H-1']])))
      }
      const rename = async (name, title) => { await go(name); await wait(400); log('RENAME', name, await press('[data-cy=conversation-title-rename]')); await wait(500); const box = page.locator('main header input:visible, [data-cy=conversation-title-input]:visible').first(); log('TYPED', await box.fill(title, { timeout: 4000 }).then(() => 'yes', (e) => String(e).slice(0, 140))); await box.press('Enter').catch(() => {}); await wait(1200); log('NOW', name, (await main()).slice(0, 90)) }
      await look('before')
      // The agent names its own conversation while the Files page is open: the row, Back and the menu follow without another press.
      { const label = await page.evaluate((id) => { const b = document.querySelector(`[data-cy="open-session-${id}"]`); return (b?.closest('li') ?? b)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv['H-1']); await go('H-1'); await say('H-1', `JOB ${JSON.stringify({ tool: 'rename_conversation', args: { conversation: label, title: 'Named by the agent' }, after: 6 })} THEN`); await press('[data-cy=rail-files]'); await wait(1200)
        const seen = () => page.evaluate((id) => JSON.stringify({ files: [...document.querySelectorAll('[data-cy=files-page] [data-cy=document-row]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim().slice(0, 60)), back: document.querySelector('[data-cy=nav-back]')?.title, menu: document.querySelector(`[data-cy="open-session-${id}"]`)?.innerText.split('\n')[0] }), conv['H-1']); let last = ''; for (const from = Date.now(); Date.now() - from < 16000; ) { const now = await seen(); if (now !== last) log('WHILE FILES IS OPEN', `${Date.now() - from} ms`, now); last = now; await wait(100) } await shot('names-by-the-agent') }
      await rename('L-1', 'Opening day plans'); await rename('H-1', 'Flour deliveries there'); await look('renamed'); await rename('H-1', 'Flour, second name'); await look('renamed again')
      { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); ({ app, page } = await open()); await wait(6000) } await go('H-1').catch(() => {}); await look('after opening the app again'); log('SERVER AWAY', sh('hit', 'network', hung)); await wait(1500); await look('server away'); await rename('H-1', 'Named while away'); await look('renamed while away'); log('SERVER BACK', sh('heal', 'network', hung)); await wait(3000)
      log('ERRORS', errors.length, JSON.stringify(errors)); await end()
    }
    if (PART === 'resting') {
      // The Ask/Auto switch of an agent on a server that goes to rest while its conversation is open, then a turn with what was chosen; and the header with little room while the server is away.
      const tidy = (t) => t.replace(/\s+/g, ' ').trim(), errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      const card = () => page.evaluate(() => { const c = document.querySelector('[data-cy=card-approval]'), b = c?.querySelector('[role=switch], input, button'); const say = (e) => (e?.innerText ?? '').replace(/\s+/g, ' ').trim(); return JSON.stringify({ switch: b ? { on: b.ariaChecked ?? b.getAttribute('aria-checked') ?? b.checked ?? null, disabled: b.disabled || b.getAttribute('aria-disabled') === 'true', title: b.title || c.title || '' } : 'none', pending: say(document.querySelector('[data-cy=card-approval-pending]')), header: say(document.querySelector('[data-cy=session-approval-indicator]')), status: say(document.querySelector('[data-cy=session-status]')) }) })
      const flip = () => page.evaluate(() => { const b = document.querySelector('[data-cy=card-approval]')?.querySelector('[role=switch], input, button'); if (!b) return 'none'; if (b.disabled || b.getAttribute('aria-disabled') === 'true') return 'disabled'; b.click(); return 'pressed' })
      const memory = async () => { await press('[data-cy=drawer-tab-info]'); await wait(300); const t = await words('[data-cy=session-drawer]').catch(() => ''); await press('[data-cy=drawer-tab-open]'); await wait(300); return /Process memory (.{0,14})/.exec(t)?.[1] ?? 'no line' }
      const rests = async (when) => { const from = Date.now(); let last = '', gone = ''; while (Date.now() - from < 440000) { const now = `${await card()} | memory ${await memory()}`.replace(/\d+ MB/, 'some MB'); if (now !== last) log('CARD', when, `${Math.round((Date.now() - from) / 1000)} s`, now); last = now; if (Date.now() - from > 290000 && !/some MB/.test(now)) { if (!gone) { gone = Date.now(); log('AT REST', when, `${Math.round((gone - from) / 1000)} s`) } else if (Date.now() - gone > 8000) break } await wait(gone || Date.now() - from > 285000 ? 700 : 8000) } await shot(`resting-${when.replace(/\W+/g, '-')}`) }
      const turn = async (when, n) => { await say('H-1', `RUN touch walk-rest-${n}.txt THEN once.`); const asked = await until(async () => (await page.locator('[data-cy=permission-allow]').count()) > 0, 12); log('A TURN', when, 'asks first', asked, '| there', await until(async () => new RegExp(`walk-rest-${n}`).test(sh('file', hung) + (() => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, 'ls ~/w'], { encoding: 'utf8', timeout: 15000 }) } catch { return '' } })()), 10), '|', await card()); if (!asked.startsWith('not')) { await press('[data-cy=permission-allow]'); await wait(5000) } }
      await go('H-1'); if (!(await page.locator('[data-cy=session-drawer]').first().isVisible().catch(() => false))) await press('[data-cy=toggle-session-panel]'); await press('[data-cy=drawer-tab-open]'); await wait(700); log('CARD', 'at the start', await card(), '| memory', await memory())
      await rests('first'); log('SWITCH', 'to Auto, at rest', await flip()); await wait(1500); log('CARD', 'after the press', await card()); await turn('after Auto was chosen at rest', 1)
      await rests('second'); log('SWITCH', 'to Ask, at rest', await flip()); await wait(1500); log('CARD', 'after the press', await card()); await turn('after Ask was chosen at rest', 2)
      const header = async (when) => { for (const w of [1280, 1000, 860, 760]) for (const panel of ['open', 'closed']) { await page.setViewportSize({ width: w, height: 860 }); const there = await page.locator('[data-cy=session-drawer]').first().isVisible().catch(() => false); if (there !== (panel === 'open')) await press('[data-cy=toggle-session-panel]'); await wait(700)
        log('HEADER', when, w, panel, JSON.stringify(await page.evaluate(() => { const h = document.querySelector('[data-cy=session-header]'), seen = (c) => { const e = h?.querySelector(c); if (!e || !e.offsetParent) return 'not shown'; const s = getComputedStyle(e), b = e.getBoundingClientRect(); return `${e.innerText.replace(/\s+/g, ' ').trim()} (${Math.round(b.width)} of ${e.scrollWidth} px${e.scrollWidth > e.clientWidth + 1 && e.clientWidth ? `, cut with ${s.textOverflow}` : ''})` }; return { provider: seen('.provider-label'), connection: seen('.connection-name'), chip: seen('[data-cy=provider-chip]'), away: seen('.disconnected'), button: seen('.header-state .bb-button'), over: h.scrollWidth - h.clientWidth } }))); await page.locator('[data-cy=session-header]').first().screenshot({ path: join(shots, `header-${when}-${w}-${panel}.png`) }).catch(() => {}) } }
      await header('near'); await page.setViewportSize({ width: 1280, height: 860 }); log('SERVER AWAY', sh('hit', 'network', hung)); log('SAID AWAY', await until(async () => /Disconnected/i.test(await words('[data-cy=session-header]')), 180)); await wait(2000); await header('away'); await page.setViewportSize({ width: 1280, height: 860 }); log('SERVER BACK', sh('heal', 'network', hung)); log('SAID BACK', await until(async () => !/Disconnected/i.test(await words('[data-cy=session-header]')), 120))
      log('ERRORS', errors.length, JSON.stringify(errors)); await end()
    }
    if (PART === 'pdf') {
      // One real PDF with words, two pages, on this computer and on the server, seen in the panel, in the menu's list and at two widths.
      const { writeFileSync } = await import('node:fs'), VIEW = '[data-cy=canonical-document-viewer]', tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy)
      const bytes = Buffer.from(await app.evaluate(async ({ BrowserWindow }) => { const w = new BrowserWindow({ show: false }); const rows = [['Rye', '3.20'], ['Spelt', '3.90'], ['Wheat', '2.40']].map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join(''); await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<style>body{font:16px sans-serif;margin:40px}td{padding:6px 24px 6px 0;border-bottom:1px solid #999}</style><h1>Price list of the bakery</h1><p>Valid from January. Öffnungszeiten: 7 to 18.</p><table>${rows}</table><div style="page-break-before:always"><h2>Second page</h2><p>Orders by phone, please.</p></div>`)); const pdf = await w.webContents.printToPDF({ pageSize: 'A4' }); w.destroy(); return pdf.toString('base64') }), 'base64')
      const here = join(root, 'prices.pdf'); writeFileSync(here, bytes); log('PDF', bytes.length, 'bytes', bytes.subarray(0, 8).toString()); log('ON THE SERVER', (() => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, 'cat > ~/w/prices.pdf; ls -l ~/w/prices.pdf'], { input: bytes, encoding: 'utf8', timeout: 20000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } })())
      const tell = async (name, args) => { await go(name); await say(name, `JOB ${JSON.stringify({ tool: 'show_to_person', args })} THEN`); log('SHOWN', name, await until(async () => /DONE\. \[call: an answer\]/.test(await words('[data-cy=transcript]')), 90)); await wait(1000) }
      const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await tell('L-1', { target: here, title: 'Prices here' }); await tell('H-1', { target: '/home/walk/w/prices.pdf', title: 'Prices on the server' })
      const see = async (when, press_) => { log('PRESS', when, await press_()); for (const at of [2500, 6000]) { await wait(at === 2500 ? 2500 : 3500); log('SEEN', when, at, JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 160))), JSON.stringify(await page.evaluate((v) => [...document.querySelectorAll(`${v} :is(iframe, embed, object, img)`)].map((e) => { const b = e.getBoundingClientRect(); return `${e.tagName} ${Math.round(b.width)}x${Math.round(b.height)} ${String(e.src ?? '').slice(0, 12)}` }), VIEW)), 'frames', page.frames().length) } await shot(`pdf-${when}`); const box = await page.locator(`${VIEW} iframe`).first().boundingBox().catch(() => null); if (box) { await page.mouse.click(box.x + 28, box.y + 28); await wait(1500); await shot(`pdf-${when}-menu-button`) } await press(`${VIEW} [data-cy=close-overlay]`); await wait(500) }
      await page.setViewportSize({ width: 1600, height: 1000 }); for (const [name, title] of [['L-1', 'Prices here'], ['H-1', 'Prices on the server']]) { await go(name); await see(`panel-${name}`, () => press('[data-cy=shown-file-open]')); await press('[data-cy=rail-files]'); await wait(1200); await see(`menu-${name}`, () => page.evaluate((title) => { const e = [...document.querySelectorAll('[data-cy=files-page] [data-cy=document-row]')].find((r) => r.innerText.includes(title)); e?.click(); return e ? 'pressed' : 'none' }, title)) }
      await page.setViewportSize({ width: 1000, height: 760 }); await go('L-1'); await see('panel-narrow', () => press('[data-cy=shown-file-open]')); log('ERRORS', errors.length, JSON.stringify(errors)); await end()
    }
    if (PART === 'panel') {
      // Files on a server in the panel's preview, from the answer, from Files here and from the Files tab. Scale 1: near, 2: every answer 150 ms late, 3: away and back.
      const how = { 1: 'near', 2: 'slow', 3: 'away' }[process.env.SCALE], VIEW = '[data-cy=canonical-document-viewer]', tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy).filter(Boolean)
      const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)))
      const ssh = (cmd) => { try { return execFileSync('ssh', ['-o', 'BatchMode=yes', hung, cmd], { encoding: 'utf8', timeout: 20000 }).trim() } catch (e) { return 'FAILED ' + String(e.stderr ?? e).slice(0, 200) } }
      log('THERE', ssh('printf "# Baking list\\n\\nrye\\n" > ~/w/list.md; mkdir -p ~/w/look; echo "<title>Shop</title><link rel=stylesheet href=look/s.css><h1>Shop</h1><img src=look/1.png><img src=look/2.png><img src=look/3.png>" > ~/w/shop.html; echo "body{background:rgb(20,90,60)} h1{color:rgb(255,180,0)} img{width:80px}" > ~/w/look/s.css; for n in 1 2 3; do echo iVBORw0KGgoAAAANSUhEUgAAADwAAAAoCAIAAAAt2Q6oAAAAQUlEQVR4nO3OAQkAIBAAsY/z/VMYyxieMFiAzdn9zjwfSIdJS0sHSEtLB0hLSwdIS0sHSEtLB0hLSwdIS0sHfJm+nAtBl4pXztYAAAAASUVORK5CYII= | base64 -d > ~/w/look/$n.png; done; printf "one\\ntwo\\n" > ~/w/log.txt; head -c 30 /dev/urandom > ~/w/oven.bin; cp ~/w/look/1.png ~/w/loaf.png; echo secret > ~/w/closed.txt; chmod 000 ~/w/closed.txt; head -c 41943040 /dev/zero | tr "\\0" a > ~/w/large.txt; ls ~/w | tr "\\n" " "'))
      const FILES = [['list.md', 'The list'], ['shop.html', 'The shop'], ['log.txt', 'The log'], ['oven.bin', 'The oven'], ['loaf.png', 'The loaf'], ['closed.txt', 'The closed one'], ['large.txt', 'The large one']]; await go('H-1'); if (P === 'codex') for (const [f, title] of FILES) { await say('H-1', `JOB ${JSON.stringify({ tool: 'show_to_person', args: { target: `/home/walk/w/${f}`, title } })} THEN`); log('SHOWN', title, await until(async () => (await textsOf('[data-cy=shown-file]')).some((t) => t.includes(title)), 60)); await wait(1200) } else { await say('H-1', `MANY ${JSON.stringify(FILES.map(([f, title]) => ({ tool: 'show_to_person', args: { target: `/home/walk/w/${f}`, title } })))} THEN`); log('SHOWN', await until(async () => /ALL 7 DONE/.test(await words('[data-cy=transcript]')), 90));  } await wait(1500)
      const inside = async () => { const f = page.frames().find((one) => one !== page.mainFrame()); return f ? Promise.race([f.evaluate(() => ({ heading: document.querySelector('h1')?.innerText, colour: getComputedStyle(document.body).backgroundColor, pictures: [...document.images].map((i) => i.naturalWidth) })).catch((e) => String(e).slice(0, 80)), wait(3000).then(() => 'no answer')]) : null }
      const look = async (when, press_) => { const from = Date.now(); let last = ''; log('PRESS', when, await press_()); while (Date.now() - from < 30000) { const now = JSON.stringify({ preview: (await textsOf(VIEW)).map((t) => t.slice(0, 180)), says: await textsOf('[data-cy=shown-file-opening], [data-cy=shown-file-failed], [data-cy=shown-file-again], [data-cy=document-opening], [data-cy=documents-list] [role=status], [data-cy=card-files] [role=status]') }); if (now !== last) { log('SEEN', when, `${Date.now() - from} ms`, now); last = now } if (Date.now() - from > 1500 && /unavailable|rye|shop\.html|one two|No preview|not found|Couldn't|loaf\.png|too large|aaaaaaaaaa/i.test(now) && !/Opening|Loading/.test(now)) break; await wait(150) } await wait(when.includes('shop') ? (how === 'slow' ? 6000 : 1500) : 200); await shot(`panel-${how}-${when.replace(/\W+/g, '-')}`); log('WHERE', when, 'in the panel', await page.locator('[data-cy=panel-preview]').count(), 'raw', await page.locator(`${VIEW} [data-cy=doc-view-raw]`).count(), 'page', JSON.stringify(await inside())); log('CLOSE', when, await press(`${VIEW} [data-cy=close-overlay]`)); await wait(500); log('FOCUS', when, await page.evaluate(() => `${document.activeElement?.dataset?.cy ?? document.activeElement?.tagName} ${(document.activeElement?.ariaLabel ?? document.activeElement?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 50)}`)); log('LEFT', when, (await textsOf(VIEW)).length) }
      const inRow = (box, title, button = '') => () => page.evaluate(([box, title, button]) => { const rows = [...document.querySelectorAll(box)].filter((e) => e.offsetParent && e.innerText.includes(title)), e = rows.at(-1), b = button ? e?.querySelector(button) : (e?.matches('button') ? e : e?.querySelector('button')); if (!b) return `none of ${rows.length}`; b.focus(); b.click(); return 'pressed' }, [box, title, button])
      const PLACES = [['answer', '[data-cy=shown-file]', '[data-cy=shown-file-open], [data-cy=shown-file-again]', '[data-cy=main-tab-conversation]'], ['files here', '[data-cy=card-files] [data-cy=document-row]', '', '[data-cy=drawer-tab-changes]'], ['files tab', '[data-cy=conversation-files] [data-cy=document-row]', '', '[data-cy=main-tab-files]']]
      const round = async (when, titles) => { for (const [place, box, button, tab] of PLACES) { await go('H-1'); log('TAB', place, await press('[data-cy=main-tab-conversation]'), await press(tab)); await wait(900); log('ROWS', place, JSON.stringify((await textsOf(box)).map((t) => t.slice(0, 110)))); for (const title of titles) await look(`${when} ${place} ${title}`, inRow(box, title, button)) } }
      if (how === 'slow') log('SLOW', sh('slow', hung, '150'))
      if (how === 'away') { log('SERVER AWAY', sh('hit', 'network', hung)); await wait(1000); await round('away', ['The list']); log('SERVER BACK', sh('heal', 'network', hung)); await wait(4000); await round('back', ['The list']) } else await round(how, ['The list', 'The shop', 'The log', 'The oven', 'The loaf', 'The closed one', 'The large one'])
      if (how === 'slow') {
        await go('H-1'); await press('[data-cy=main-tab-conversation]'); await wait(600); const open_ = (title) => inRow('[data-cy=shown-file]', title, '[data-cy=shown-file-open]')()
        log('TWO QUICKLY', await open_('The list'), await wait(300), await open_('The log')); for (const at of [1000, 4000, 9000]) { await wait(at === 1000 ? 1000 : at === 4000 ? 3000 : 5000); log('SEEN', 'two quickly', at, JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 120))), JSON.stringify(await textsOf('[data-cy=shown-file-opening]'))) } await press(`${VIEW} [data-cy=close-overlay]`); await wait(500)
        await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await go('H-1'); await press('[data-cy=main-tab-conversation]'); await wait(600); log('LEAVES MEANWHILE', await open_('The list'), await wait(300), await go('L-1')); await wait(9000); log('SEEN', 'in the other conversation', (await textsOf(VIEW)).length); await go('H-1'); await wait(900); log('SEEN', 'back in the first', JSON.stringify((await textsOf(VIEW)).map((t) => t.slice(0, 120)))); await shot('panel-slow-back')
      }
      log('ERRORS', errors.length, JSON.stringify([...new Set(errors)])); await end()
    }
    if (PART === 'arrives') {
      // Do the words every agent gets reach Claude whole, alone (scale 1) and beside four other servers (scale 4), and is it reminded of what it showed after a compaction?
      const { writeFileSync } = await import('node:fs'), mine = join(root, 'bakery'); mkdirSync(mine, { recursive: true })
      if (process.env.SCALE === '4') for (const name of ['bakery', 'market', 'weather', 'garden']) log('SERVER', name, JSON.stringify(await page.evaluate((name) => window.api.runtime.registerExternalMcpServer({ name, url: `http://127.0.0.1:8765/mcp/${name}`, reach: 'everyone' }).catch((e) => String(e)), name)))
      const calls = ['one', 'two', 'three', 'four'].map((name) => { writeFileSync(join(mine, `${name}.md`), `# Page ${name}\n`); return { tool: 'show_to_person', args: { target: join(mine, `${name}.md`), about: `about ${name}` } } })
      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await go('L-1'); await say('L-1', `MANY ${JSON.stringify(calls)} THEN`); log('SHOWN', await until(async () => /ALL 4 DONE/.test(await words('[data-cy=transcript]')), 90))
      const next = async (text) => { const n = (await words('[data-cy=transcript]')).split(/Answer \d+\./).length; await say('L-1', text); log('ANSWERED', text, await until(async () => (await words('[data-cy=transcript]')).split(/Answer \d+\./).length > n, 90)); await wait(1500) }
      await next('First after the showing.'); await next('Second after the showing.')
      log('COMPACT', JSON.stringify(await page.evaluate((id) => window.api.runtime.compact({ sessionId: id }).then(() => 'asked', (e) => String(e)), conv['L-1']))); await wait(20000); log('AFTER COMPACT', (await words('[data-cy=transcript]')).slice(-400)); await shot('compacted')
      await next('First after the compaction.'); await next('Second after the compaction.'); await end()
    }
    if (PART === 'pressed') {
      // Everything a person can press on what agents showed, once: a full list, long titles, every kind, small windows, the keyboard.
      const { writeFileSync } = await import('node:fs'), mine = join(root, 'bakery'); mkdirSync(join(mine, 'photos'), { recursive: true }); mkdirSync(join(mine, 'Oven.app'), { recursive: true })
      const long = 'Everything we know about the opening hours, the prices and the plans for the weekend market, with the notes from the last three meetings and what the baker said about them', solid = 'Unbroken' + 'opening-hours_and_prices'.repeat(6)
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
      const pdf = '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n'
      const kinds = [['page.md', '# A text\n\n' + 'Rye, spelt and wheat. '.repeat(400)], ['page.html', '<title>A web page</title><p>Hello</p>'], ['loaf.png', png, 'A picture'], ['list.pdf', pdf, 'A PDF'], ['log.txt', 'one\ntwo\n', 'A log'], ['data.json', '{"rye": 3}', 'Some data'], ['all.zip', 'PK', 'An archive'], ['start.sh', '#!/bin/sh\necho hello\n', 'A small program'], ['empty.md', '', 'An empty file'], ['odd.txt', Buffer.from([0xff, 0xfe, 0x00, 0x41]), 'No text at all'], ['broken.png', 'words', 'Not a picture'], ['big.txt', 'x'.repeat(1_200_000), 'A very large text'], ["it's \"quoted\" & <b>bold.md", '# It is <b>not</b> bold\n']]
      const calls = kinds.map(([name, text, title]) => { writeFileSync(join(mine, name), text, { mode: name.endsWith('.sh') ? 0o755 : 0o644 }); return { target: join(mine, name), ...(title && { title }) } })
      for (let i = 1; i <= 24; i++) { writeFileSync(join(mine, `note ${i}.md`), `# Note ${i} of many\n`); calls.push({ target: join(mine, `note ${i}.md`), about: i % 3 ? 'one of many' : `${long}, once more` }) }
      writeFileSync(join(mine, 'long.md'), 'long'); writeFileSync(join(mine, `${solid}.md`), 'solid'); calls.push({ target: join(mine, 'long.md'), title: long, about: long, what_changed: long }, { target: join(mine, `${solid}.md`), title: solid, about: solid }, { target: join(mine, 'photos'), title: 'The photos' }, { target: join(mine, 'Oven.app'), title: 'The oven program' }, { target: 'https://bakery.example/menu?week=52', title: 'The menu on the web' }, { target: `https://bakery.example/${'a-long-way/'.repeat(14)}` })
      await app.evaluate(({ shell }) => { globalThis.walkOpened = []; for (const [what, how] of [['openPath', 'opened'], ['openExternal', 'browser']]) shell[what] = async (x) => { globalThis.walkOpened.push(`${how} ${x}`); return '' }; shell.showItemInFolder = (x) => { globalThis.walkOpened.push(`in its folder ${x}`) } })
      const system = () => app.evaluate(() => globalThis.walkOpened.splice(0).map((x) => x.slice(0, 160))), tidy = (t) => t.replace(/\s+/g, ' ').trim(), textsOf = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map(tidy)
      const wide = () => page.evaluate(() => { const out = []; for (const sel of ['body', 'main', '[data-cy=conversation-files]', '[data-cy=documents-list]', '[data-cy=card-files]', '[data-cy=transcript]', '[data-cy=file-rows]', '[data-cy=canonical-document-viewer]']) for (const e of document.querySelectorAll(sel)) if (e.offsetParent !== null || e === document.body) if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) out.push(`${sel} ${e.scrollWidth} in ${e.clientWidth}`); const beyond = [...document.querySelectorAll('[data-cy=shown-file], [data-cy=document-row]')].filter((e) => e.offsetParent && [...e.querySelectorAll('*')].some((x) => x.getBoundingClientRect().right > e.getBoundingClientRect().right + 1)).length; return { wider: [...new Set(out)], rowsWithSomethingBeyondThem: beyond } })
      const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)) })
      const viewer = async () => (await textsOf('[data-cy=canonical-document-viewer]')).map((t) => t.slice(0, 170)), shut = async () => { for (let i = 0; i < 3 && (await page.locator('[data-cy=canonical-document-viewer]').count()); i++) { await page.keyboard.press('Escape'); await wait(350) } return (await page.locator('[data-cy=canonical-document-viewer]').count()) ? 'STILL OPEN' : 'closed' }
      const pressIn = async (where, i) => page.evaluate(([where, i]) => { const b = [...document.querySelectorAll(where)].filter((e) => e.offsetParent)[i]; if (!b) return 'none'; b.scrollIntoView({ block: 'center' }); if (b.disabled || b.tagName === 'DIV') return `no press: ${b.innerText.replace(/\s+/g, ' ').slice(0, 60)}`; b.click(); return b.innerText.replace(/\s+/g, ' ').slice(0, 60) }, [where, i]), howMany = (where) => page.evaluate((where) => [...document.querySelectorAll(where)].filter((e) => e.offsetParent).length, where)
      const rest = process.env.SCALE === '9', all = async (name, where, most = 60) => { if (rest) return; const n = await howMany(where); log(name, 'THERE ARE', n); for (let i = 0; i < Math.min(n, most); i++) { const said = await pressIn(where, i); await wait(900); const v = await viewer(); log(name, i + 1, JSON.stringify(said), '| system', JSON.stringify(await system()), '| viewer', JSON.stringify(v), '|', await shut()) } }

      await begin('L-1', LOCAL, 'Local one: hello.', 'choose-auto'); await go('L-1'); await say('L-1', `MANY ${JSON.stringify(calls.map((args) => ({ tool: 'show_to_person', args })))} THEN`)
      log('SHOWN IN ONE ANSWER', calls.length, await until(async () => /ALL \d+ DONE/.test(await words('[data-cy=transcript]')), 120)); await wait(2500); await shot('answer'); log('LINES IN THE ANSWER', await howMany('[data-cy=shown-file]')); log('ROOM, 1280', JSON.stringify(await wide()))
      log('FIRST LINES', JSON.stringify((await textsOf('[data-cy=shown-file]')).slice(0, 16).map((t) => t.slice(0, 140)))); log('LONG LINES', JSON.stringify((await textsOf('[data-cy=shown-file]')).slice(-6).map((t) => t.slice(0, 260))))
      await all('LINE OPEN', '[data-cy=shown-file-open]', 14); await all('LINE REVEAL', '[data-cy=shown-file-reveal]', 14); await all('LINE LINK', '[data-cy=shown-file-link]'); await all('LINE AGAIN', '[data-cy=shown-file-again]')
      await all('LINE TITLE', '[data-cy=shown-file] button.title', 3)
      await all('PANEL', '[data-cy=card-files] [data-cy=document-row]', 60); await shot('panel'); log('PANEL OTHER PRESSES', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=card-files] button')].filter((b) => b.offsetParent && b.dataset.cy !== 'document-row').map((b) => (b.dataset.cy ?? '') + ' ' + (b.ariaLabel ?? b.innerText)))))
      await press('[data-cy=main-tab-files]'); await wait(1200); await shot('files'); log('ROOM IN FILES', JSON.stringify(await wide())); await all('FILES', '[data-cy=conversation-files] [data-cy=document-row]')
      const box = page.locator('[data-cy=documents-search]'); for (const what of ['many', 'oven', 'nothing like it', '']) { await box.fill(what); await wait(500); log('SEARCH', JSON.stringify(what), JSON.stringify(await textsOf('[data-cy=documents-count]')), await howMany('[data-cy=conversation-files] [data-cy=document-row]'), JSON.stringify(await textsOf('[data-cy=documents-no-match]'))) }
      // Everything the viewer offers, on a text and on a picture.
      for (const title of ['A text', 'A picture']) { await page.evaluate((title) => [...document.querySelectorAll('[data-cy=conversation-files] [data-cy=document-row]')].find((e) => e.innerText.includes(title))?.click(), title); await wait(1200); const n = await howMany('[data-cy=canonical-document-viewer] button'); for (let i = 0; i < n; i++) { const b = await page.evaluate((i) => { const b = [...document.querySelectorAll('[data-cy=canonical-document-viewer] button')].filter((e) => e.offsetParent)[i]; const s = b ? `${b.dataset.cy ?? ''} ${b.ariaLabel ?? b.innerText}`.trim() : 'gone'; if (b && !/close/i.test(s)) b.click(); return s }, i); await wait(500); log('VIEWER', title, JSON.stringify(b), '| system', JSON.stringify(await system()), '| says', JSON.stringify((await viewer()).map((t) => t.slice(0, 110)))) } await shot(`viewer-${title.replace(' ', '-')}`); log('VIEWER', title, await shut()) }
      // By the keyboard alone: into the list, down three, Enter, Escape; where is the focus then?
      await box.focus(); for (let i = 0; i < 3; i++) await page.keyboard.press('Tab'); const at_ = () => page.evaluate(() => `${document.activeElement?.dataset?.cy ?? document.activeElement?.tagName} ${document.activeElement?.innerText?.replace(/\s+/g, ' ').slice(0, 50) ?? ''}`); log('KEYBOARD', 'on', await at_()); await page.keyboard.press('Enter'); await wait(1200); log('KEYBOARD', 'opened', JSON.stringify(await viewer()), JSON.stringify(await system())); log('KEYBOARD', await shut(), '| back on', await at_())
      for (const [w, h] of [[1000, 700], [800, 640], [1700, 1000]]) { await page.setViewportSize({ width: w, height: h }); await wait(900); await press('[data-cy=main-tab-files]'); await wait(500); await shot(`files-${w}`); log('ROOM IN FILES', w, JSON.stringify(await wide())); await press('[data-cy=main-tab-conversation]'); await wait(700); await shot(`answer-${w}`); log('ROOM IN THE ANSWER', w, JSON.stringify(await wide())) }
      await page.setViewportSize({ width: 1280, height: 860 }); await press('[data-cy=main-tab-files]'); await wait(700)
      // The viewer's own Close, and where the focus is then.
      await press('[data-cy=conversation-files] [data-cy=document-row]'); await wait(1200); log('CLOSE PRESSED', (await viewer()).length, await press('[data-cy=canonical-document-viewer] [data-cy=close-overlay]')); await wait(700); log('CLOSED BY ITS PRESS', (await viewer()).length === 0, await at_())
      const doneBefore = async () => (await words('[data-cy=transcript]')).split(/DONE\. \[call: an answer\]/).length, tell = async (tool, args) => { await go('L-1'); await press('[data-cy=main-tab-conversation]'); await wait(700); const n = await doneBefore(); log('TOLD', tool, await say('L-1', `JOB ${JSON.stringify({ tool, args })} THEN`), await until(async () => (await doneBefore()) > n, 60)); await wait(1500) }
      for (const theme of ['brocrew', 'synthwave']) { await tell('set_theme', { id: theme }); await page.evaluate(() => document.querySelector('[data-cy=shown-file]')?.scrollIntoView({ block: 'center' })); await wait(500); await shot(`answer-${theme}`); await press('[data-cy=main-tab-files]'); await wait(900); await shot(`files-${theme}`); await press('[data-cy=conversation-files] [data-cy=document-row]'); await wait(1200); await shot(`viewer-${theme}`); await shut() }
      // A file kept with work: from its count in the Graph to the attached files, and back.
      await tell('update_work', { resources: [join(mine, 'log.txt')], status: 'One attached.' }); await press('[data-cy=main-tab-graph]'); await wait(2500); await shot('graph')
      log('GRAPH', JSON.stringify(await page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=conversation-graph] button')].filter((e) => e.offsetParent && /file/i.test(`${e.dataset.cy} ${e.ariaLabel} ${e.title} ${e.innerText}`)); const said = b.map((e) => `${e.dataset.cy ?? ''} ${e.ariaLabel ?? e.innerText}`); b[0]?.click(); return said }))); await wait(3000); await shot('attached'); log('ATTACHED', JSON.stringify((await textsOf('[data-cy=files-library]')).map((t) => t.slice(0, 300)))); log('ATTACHED FILE', await pressIn('[data-cy=files-library] [data-cy=library-file]', 0)); await wait(1500); log('ATTACHED FILE', JSON.stringify(await viewer()), await shut()); log('BACK', await press('[data-cy=attachments-back]')); await wait(900); log('BACK IS', JSON.stringify(await page.evaluate(() => document.querySelector('[role=tab][aria-selected=true]')?.innerText)), await howMany('[data-cy=conversation-graph]'))
      await press('[data-cy=main-tab-files]'); await wait(900); log('FILES AFTER', JSON.stringify(await textsOf('[data-cy=documents-count]'))); log('ERRORS IN THE WINDOW', errors.length, JSON.stringify([...new Set(errors)].slice(0, 12))); await end()
    }
    if (PART === 'detached') {
      // A long command that an agent starts detached on the server: does it outlive a quit, and an update of the server's program?
      const RAN = '/home/walk/w/ran.txt', still = () => sh('sleepers', hung).trim(), end_ = async (n) => { await go(n); await wait(1500); log('END', n, (await words('[data-cy=transcript]')).slice(-420)) }
      const start = async (name, text) => { await begin(name, H, `${name}: hello.`, 'choose-auto'); await wait(6000); await say(name, text); await wait(14000); await end_(name) }
      await start('D-1', `RUN nohup sh -c "sleep 60; echo nohup-done >> ${RAN}" >/dev/null 2>&1 & THEN go.`)
      await start('D-2', `RUN setsid nohup sh -c "sleep 60; echo setsid-done >> ${RAN}" >/dev/null 2>&1 & THEN go.`)
      await start('D-3', 'RUN setsid nohup sleep 3000 >/dev/null 2>&1 & THEN go.')
      log('RUNNING THERE', still()); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); await new Promise((r) => setTimeout(r, 75000)); log('75s CLOSED', still(), 'ran', sh('ran', hung).replace(/\n/g, ' '))
      appDir = join(here, 'apps/desktop-next'); mark = Date.now(); ({ app, page } = await open()); await wait(40000); log('AFTER THE UPDATE', still(), sh('version', hung)); await end_('D-3'); await shot('detached-D-3'); await end()
    }
    if (PART === 'seen') {
      // Files and lists of agents on a server, as they really are. QUEUE 0: folders and the file manager. 1: the lists and the path too.
      const all = process.env.QUEUE === '1'
      log('ZOOM', await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2); return 'ok' }).catch((e) => 'no ' + e)); await page.setViewportSize({ width: 2560, height: 1720 }).catch((e) => log('SIZE', String(e))); await wait(1000)
      const { mkdirSync, writeFileSync } = await import('node:fs'); mkdirSync('/tmp/walk-story/product photos', { recursive: true }); writeFileSync('/tmp/walk-story/release-notes.md', 'Made up.\n'); writeFileSync('/tmp/walk-story/product photos/one.txt', 'Made up.\n')
      const picture = async (name) => { await shot(`seen-${name}`); log('PICTURE', name) }
      await begin('N-1', LOCAL, 'Write the release notes.', 'choose-auto'); if (all) log('FILE THERE', sh('put', hung, 'w/reports/checkout.md', '# Checkout: the product list is loaded twice.')); await begin('A-1', H, 'Why does the checkout page take so long?', 'choose-auto'); await wait(2000)
      const count = (cy) => page.locator(`[data-cy="${cy}"]`).count()
      const tab = (id) => press(`[data-cy=drawer-tab-${id}]`)
      for (const [name, where] of [['N-1', 'this computer'], ['A-1', 'the server']]) {
        await go(name); log('TAB', await tab('open')); await wait(900)
        log('FINDER', where, 'on the card', await count('card-workspace-open'), 'copy the path', await count('card-workspace-copy'))
        if (name === 'A-1' && (await count('card-workspace-open'))) { await press('[data-cy=card-workspace-open]'); await wait(700); log('FINDER SAYS', await words('.workspace-said').catch(() => 'nothing')) }
        await picture(`finder-${name}`); log('TAB', await tab('info')); await wait(900); log('FINDER', where, 'under Info', await count('info-reveal-cwd'), 'the folder', await words('[data-cy=session-cwd]').catch(() => 'none')); await picture(`info-${name}`); await tab('open')
      }
      const drop = async (path) => { const box = await page.locator('[data-cy=prompt-input]').first().boundingBox(), cdp = await page.context().newCDPSession(page), x = box.x + 60, y = box.y + 20, data = { items: [], files: [path], dragOperationsMask: 1 }; for (const type of ['dragEnter', 'dragOver', 'drop']) { await cdp.send('Input.dispatchDragEvent', { type, x, y, data }); await wait(200) } await wait(1200) }
      await go('N-1'); await go('A-1'); await drop('/tmp/walk-story/product photos'); await say('A-1', 'Use these pictures.'); await wait(2500); await picture('folder')
      log('FOLDER TO THE SERVER', await page.evaluate(() => { const e = [...document.querySelectorAll('main *')].filter((e) => /folder can/i.test(e.textContent)).at(-1); return e?.textContent?.trim() ?? 'nothing said' }))
      await page.locator('[data-cy=prompt-input]').first().fill('').catch(() => {}); for (let i = 0; i < 3; i++) { await press('[data-cy^=detach-]'); await wait(200) }
      if (P === 'codex') { await say('A-1', 'CALL update_work {"status":"Photos are ready.","resources":["/home/walk/w"]}'); await wait(5000); log('FOLDER FROM THE SERVER', (await words('[data-cy=transcript]')).slice(-500)); log('ON THE SERVER', sh('turns', hung).slice(-900)); await picture('folder-back') }
      if (!all) await end()
      // Long names, given as a person gives them: the lists have to follow.
      log('RENAMED', await page.evaluate(async ([P, H]) => { const all = await window.api.runtime.providerConnections(), said = []; for (const [was, name] of [[H, 'Build server Frankfurt am Main'], ['Helper box', 'Test server']]) { const one = all.find((c) => c.name === was); if (one) { await window.api.runtime.updateProviderConnection({ provider: one.provider, connectionId: one.id, name, description: null, fields: { host: one.sshHost } }).catch(() => window.api.runtime.updateProviderConnection({ provider: one.provider, connectionId: one.id, name, description: null })); said.push(name) } } return said.join(', ') }, [P, H]).catch((e) => 'no ' + e))
      const line = async (name) => page.evaluate((id) => { const e = document.querySelector(`[data-cy="open-session-${id}"]`), row = e?.closest('.conversation-row') ?? e, small = row?.querySelector('small'); if (!small) return 'no row'; const word = [...small.querySelectorAll('span')].find((x) => !x.childElementCount && /disconnected|idle|active/.test(x.textContent)); return `${small.innerText.replace(/\s+/g, ' ')} | state whole ${word ? word.scrollWidth <= word.clientWidth + 1 && word.getBoundingClientRect().right <= small.getBoundingClientRect().right + 1 : 'no state'} | hover ${small.title}` }, conv[name])
      const lines = async (when) => { for (const name of ['A-1', 'H-1', 'N-1']) log('LIST', when, name, await line(name)) }
      const press_ = (text) => page.evaluate((text) => { const b = [...document.querySelectorAll('main button, main [role=tab], main a')].find((e) => e.offsetParent && e.innerText.trim() === text); b?.click(); return b ? 'ok' : 'none' }, text)
      const places = async (when) => {
        await go('A-1'); await wait(800); await lines(when); log('HEADER', when, (await words('main')).slice(0, 230)); await picture(`list-${when}`)
        await press_('Graph'); await wait(2500); log('GRAPH', when, await page.evaluate(() => [...document.querySelectorAll('[data-cy^="forest-row-"]')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' ## '))); await picture(`graph-${when}`); await press_('Conversation')
        await press('[data-cy=rail-team]'); await wait(2500); log('TEAM', when, await page.evaluate(() => [...document.querySelectorAll('[data-cy^="team-conversation-"] .conversation-row')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' ## '))); await picture(`team-${when}`)
        await page.keyboard.press('Control+k'); await wait(900); log('SEARCH', when, await page.evaluate(() => [...document.querySelectorAll('[data-cy^="palette-row-open-"] .conversation-row')].map((e) => e.innerText.replace(/\s+/g, ' ')).join(' ## '))); await picture(`search-${when}`); await page.keyboard.press('Escape'); await wait(400)
      }
      await wait(1500); await places('here')
      // The file the answer names was there before it.
      await go('N-1'); await go('A-1'); await wait(500)
      const path = () => page.evaluate(() => [...document.querySelectorAll('[data-cy=transcript] .message-path')].map((e) => `${e.innerText.trim()} [${[...e.querySelectorAll('button')].map((b) => b.title).join(', ')}] ${e.querySelector('[title]')?.title ?? ''}`).join(' ## ') || 'plain')
      log('PATH', await until(async () => (await path()) !== 'plain', 20), await path()); await picture('path')
      log('OPEN A COPY', await press('[data-cy=transcript] [data-cy=message-path]')); await wait(4000); log('OPENED', await page.evaluate(() => (document.querySelector('[role=dialog], [data-cy=document-overlay], .overlay-host')?.innerText ?? 'no viewer').replace(/\s+/g, ' ').slice(0, 300))); await picture('path-opened'); await page.keyboard.press('Escape'); await wait(500)
      await press_('Files'); await wait(1500); log('FILES', (await words('main')).slice(150, 600)); await picture('files'); await press_('Conversation')
      // The server goes away while an agent there is at work.
      await say('A-1', 'slow 200'); await wait(3000); log('AT WORK', await line('A-1')); log('NETWORK GOES', sh('hit', 'network', hung)); await go('A-1')
      log('NOTICED', await until(async () => /Disconnected\./.test((await words('main')).slice(0, 400)), 150)); await wait(1500); await places('away')
      await go('A-1'); log('PATH AWAY', await path())
      log('NETWORK BACK', sh('heal', 'network', hung)); log('MET AGAIN', await until(async () => !/disconnected/.test(await line('A-1')), 150)); await lines('back'); log('PATH BACK', await until(async () => (await path()) !== 'plain', 20), await path()); await picture('list-back')
      await end()
    }
    if (PART === 'drawings') {
      // Real pages with a made-up story, and the proposed words put into them for the picture only.
      log('ZOOM', await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(2); return 'ok' }).catch((e) => 'no ' + e)); await page.setViewportSize({ width: 2560, height: 1720 }).catch((e) => log('SIZE', String(e))); await wait(1000)
      const { mkdirSync, writeFileSync } = await import('node:fs'); mkdirSync('/tmp/walk-story/product photos', { recursive: true }); writeFileSync('/tmp/walk-story/release-notes.md', 'Made up.\n'); writeFileSync('/tmp/walk-story/product photos/one.txt', 'Made up.\n')
      const dress = () => page.evaluate(() => { const swap = [['Kept words 1.', 'Check the backups.'], ['Kept words 2.', 'And yesterday?'], ['Claude box', 'Build server Frankfurt'], ['Helper box', 'Test server'], ['Codex box', 'Old server'], ['Second box', 'Spare server'], ['sleep 3000', 'npm run test:import'], ['A made-up step', 'Import test']]; const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let t = walk.nextNode(); t; t = walk.nextNode()) for (const [a, b] of swap) if (t.nodeValue.trim() === 'w') t.nodeValue = 'shop'; else if (t.nodeValue.includes(a)) t.nodeValue = t.nodeValue.replaceAll(a, b) })
      const picture = async (name) => { await dress(); await shot(`draw-${name}`); log('PICTURE', name) }
      await begin('N-1', LOCAL, 'Write the release notes.', 'choose-auto'); await wait(2500); await picture('path-local'); const control = await page.evaluate(() => document.querySelector('[data-cy=transcript] .message-path')?.outerHTML ?? 'none'); log('CONTROL', control.slice(0, 900))
      await begin('X-1', 'Helper box', 'Tidy up the old branches.', 'choose-auto'); await begin('B-1', H, 'Run the long import test in the background.', 'choose-auto'); await wait(2500); await picture('background-today'); log('MEMORY', sh('mem', hung))
      await begin('A-1', H, 'Why does the checkout page take so long?', 'choose-auto'); await wait(2500); await picture('path-today')
      log('DRAWN', await page.evaluate((control) => { const p = [...document.querySelectorAll('[data-cy=transcript] p')].find((e) => e.textContent.includes('reports/checkout.md')); if (!p) return 'no such words'; const made = control.replaceAll('/tmp/walk-story/release-notes.md', 'reports/checkout.md'); p.innerHTML = p.innerHTML.replace('reports/checkout.md', made); const b = p.querySelector('[data-cy=message-path]'), tip = document.createElement('span'); tip.textContent = 'Open a copy'; tip.style.cssText = 'position:absolute;transform:translate(-20px,22px);background:#0b1626;border:1px solid #3a4f69;border-radius:6px;padding:2px 8px;font-size:12px;white-space:nowrap;z-index:9'; b?.after(tip); return 'ok' }, control)); await wait(300); await picture('path-proposed')
      const drop = async (path) => { const box = await page.locator('[data-cy=prompt-input]').first().boundingBox(), cdp = await page.context().newCDPSession(page), x = box.x + 60, y = box.y + 20, data = { items: [], files: [path], dragOperationsMask: 1 }; for (const type of ['dragEnter', 'dragOver', 'drop']) { await cdp.send('Input.dispatchDragEvent', { type, x, y, data }); await wait(200) } await wait(1200) }
      await go('N-1'); await go('A-1'); await drop('/tmp/walk-story/product photos'); await say('A-1', 'Use these pictures.'); await wait(2500); await picture('folder-today')
      log('DRAWN', await page.evaluate(() => { const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let t = walk.nextNode(); t; t = walk.nextNode()) if (/A folder cannot be copied to a server yet/.test(t.nodeValue)) { t.nodeValue = "A folder can't be sent to a server. Send it as a .zip file, or name a folder that is already there."; return 'ok' } return 'no such words' })); await picture('folder-proposed')
      await page.locator('[data-cy=prompt-input]').first().fill('').catch(() => {}); for (let i = 0; i < 3; i++) { await press('[data-cy^=detach-]'); await wait(200) }
      await say('A-1', 'Yes, fix it.'); await wait(4000); log('MEMORY', sh('mem', hung)); log('NETWORK GOES', sh('hit', 'network', hung)); log('NOTICED', await until(async () => /Disconnected\./.test((await words('main')).slice(0, 300)), 150)); await picture('header-away')
      const rows = () => page.evaluate((ids) => Object.entries(ids).map(([name, id]) => { const e = document.querySelector(`[data-cy="open-session-${id}"]`); return `${name}: ${(e?.closest('.conversation-row') ?? e)?.querySelector('small')?.outerHTML?.slice(0, 700)}` }), conv)
      // Which words a row would say: where it runs in place of a folder name, and that its server is away.
      const says = { 'A-1': ['Build server Frankfurt', 'disconnected'], 'B-1': ['Build server Frankfurt', 'disconnected'], 'H-1': ['Build server Frankfurt', 'disconnected'], 'X-1': ['Test server', 'idle · shop'] }
      // The name gives way when there is no room; the state always stands whole.
      const redraw = () => page.evaluate(([ids, says]) => { const done = [], put = (small, name, state, lead = '') => { if (!small) return false; small.innerHTML = ''; small.style.display = 'flex'; small.style.maxWidth = '100%'; const a = document.createElement('span'), b = document.createElement('span'); a.textContent = lead + name; b.textContent = '\u00a0· ' + state; a.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:0 1 auto'; b.style.cssText = 'flex:none;white-space:nowrap'; small.append(a, b); return true }
        for (const [name, [where, state]] of Object.entries(says)) { const id = ids[name], label = document.querySelector(`[data-cy="open-session-${id}"]`)
          if (put((label?.closest('.conversation-row') ?? label)?.querySelector('small'), where, state)) done.push(name + ' list')
          if (put(document.querySelector(`[data-cy="forest-row-${id}"] small`), where, state)) done.push(name + ' graph')
          if (put(document.querySelector(`[data-cy="team-conversation-${id}"] small`), where, state)) done.push(name + ' team') }
        return done }, [conv, says])
      await go('B-1'); await wait(1200); log('B-1 SAYS', (await words('main')).slice(0, 260)); await go('H-1'); await wait(1200); log('H-1 SAYS', (await words('main')).slice(0, 260))
      await go('N-1'); await wait(1200); log('ROWS', JSON.stringify(await rows())); await picture('list-today'); log('REDRAWN', JSON.stringify(await redraw())); await picture('list-proposed')
      const press_ = (text) => page.evaluate((text) => { const b = [...document.querySelectorAll('main button, main [role=tab], main a')].find((e) => e.offsetParent && e.innerText.trim() === text); b?.click(); return b ? 'ok' : 'none' }, text)
      await go('A-1'); log('GRAPH', await press_('Graph')); await wait(2500); await picture('graph-today'); log('GRAPH CARD', await page.evaluate(() => [...document.querySelectorAll('[data-cy^="forest-row-"]')].map((e) => e.outerHTML.slice(0, 300)).join(' ### '))); log('REDRAWN', JSON.stringify(await redraw())); await picture('graph-proposed'); await press_('Conversation')
      log('TEAM', await press('[data-cy=rail-team]')); await wait(2500); await picture('team-today'); await page.evaluate(() => { const l = document.querySelector('[data-cy^=team-shelf]'); if (l) l.style.maxHeight = 'none' }); await picture('team-today-whole'); log('REDRAWN', JSON.stringify(await redraw())); await picture('team-proposed')
      await end()
    }
    if (PART === 'waits' || PART === 'calls' || PART === 'stops') {
      const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }, reopen = async () => { mark = Date.now(); ({ app, page } = await open()) }
      const head = async () => (await words('main')).slice(0, 230), gone = async (s) => until(async () => /Disconnected\./.test(await head()), s), met = async (s) => until(async () => !/Disconnected\.|Checking…/.test(await head()), s)
      // How often some words are in what the model was sent: turns that hold them, and the most in one turn.
      const heardOf = (box, w) => { const lines = sh('turns', box).split('\n').filter((l) => l.includes(w)); return `${lines.length} turns, at most ${Math.max(0, ...lines.map((l) => l.split(w).length - 1))} in one` }
      if (PART === 'stops') {
        // After reopening, with the server away: does archiving the conversation, or pausing everything, keep a waiting message from going in?
        const names = ['A-1', 'P-1'], of_ = (n) => `Waited words of ${n}.`, look = async (when, n) => { await go(n); await wait(900); log(when, n, 'head', (await head()).slice(0, 120), '| waiting', JSON.stringify((await page.locator('[data-cy=queued-entry]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))), '| red', JSON.stringify(await page.locator('[data-cy=session-error], [data-cy=archive-refused], [data-cy=paused-strip]').allInnerTexts()), '| end', (await words('[data-cy=transcript]').catch(() => 'no page')).slice(-200)); await shot(`stops-${when.replace(/ /g, '-')}-${n}`) }, count = (when) => { for (const n of names) log(when, n, 'THE MODEL GOT IT IN', heardOf(hung, of_(n))) }
        for (const n of names) await begin(n, H, `${n}: hello.`, 'choose-auto'); for (const n of names) await say(n, 'Work on this, a slow 45 one.'); await wait(2500); log('NETWORK GOES', sh('hit', 'network', hung)); for (const n of names) await say(n, of_(n)); log('NOTICED', await gone(150))
        await quit(); await reopen(); await wait(5000); await go('A-1'); log('DISCONNECTED AFTER', await gone(150))
        log('ARCHIVE', await press('[data-cy=conversation-more]')); await wait(700); log('ARCHIVE', await press('[data-cy=archive-conversation]')); await wait(4000); log('ASKS', (await words('body')).match(/Archive[^.]{0,160}\./)?.[0] ?? 'nothing'); await shot('stops-archive'); await look('archived', 'A-1')
        await go('P-1'); log('PAUSE', await press('[data-cy=pause]')); await wait(500); log('PAUSE, SECOND PRESS', await press('[data-cy=pause]')); await wait(2500); await look('paused', 'P-1'); log('NETWORK BACK', sh('heal', 'network', hung)); await wait(35000); count('paused, server back'); await look('server back', 'P-1'); await look('server back', 'A-1')
        await go('P-1'); await wait(500); log('CANCEL IT', await press('[data-cy=cancel-queued]')); await wait(1500); await look('withdrawn', 'P-1'); log('GO ON', await press('[data-cy=pause]')); await wait(25000); await look('goes on', 'P-1'); count('goes on'); await quit(); await reopen(); await wait(25000); count('opened once more'); await end()
      }
      if (PART === 'waits') {
        // I-1 idle, E-1 to go in, Q-1 withdrawn before the quit, W-1 to be withdrawn after opening, D-1 only typed.
        const names = ['I-1', 'E-1', 'Q-1', 'W-1', 'S-1', 'D-1'], of_ = (n) => `Waited words of ${n}.`
        const look = async (when, n) => { await go(n); await wait(900); log(when, n, 'head', (await head()).slice(0, 150), '| waiting', JSON.stringify((await page.locator('[data-cy=queued-entry]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))), '| blocked', JSON.stringify(await page.locator('[data-cy=send-blocked]').allInnerTexts()), '| typed', JSON.stringify(await page.locator('[data-cy=prompt-input]').first().inputValue({ timeout: 2000 }).catch(() => 'no box')), '| red', JSON.stringify(await page.locator('[data-cy=session-error], .turn-error, .liveness-detail').allInnerTexts()), '| end', (await words('[data-cy=transcript]')).slice(-230)); await shot(`waits-${when.replace(/ /g, '-')}-${n}`) }
        const all = async (when) => { for (const n of names) await look(when, n) }, count = (when) => { for (const n of names) log(when, n, 'THE MODEL GOT IT IN', heardOf(hung, of_(n))) }
        for (const n of names) await begin(n, H, `${n}: hello.`, 'choose-auto')
        for (const n of ['E-1', 'Q-1', 'W-1', 'S-1']) await say(n, 'Work on this, a slow 45 one.'); await wait(2500)
        log('NETWORK GOES', sh('hit', 'network', hung)); for (const n of ['E-1', 'Q-1', 'W-1', 'S-1', 'I-1']) await say(n, of_(n)); await look('at once', 'E-1'); await look('at once', 'I-1')
        await go('Q-1'); await wait(500); log('WITHDRAWN BEFORE THE QUIT', await press('[data-cy=cancel-queued]')); await wait(1200); await look('withdrawn', 'Q-1')
        await go('E-1'); log('NOTICED', await gone(150)); await say('D-1', of_('D-1')); await all('away'); count('before the quit')
        await quit(); await reopen(); await wait(6000); await all('opened'); await go('W-1'); log('DISCONNECTED AFTER', await gone(150), ((Date.now() - mark) / 1000).toFixed(0) + 's after opening'); await all('opened and away')
        await go('W-1'); await wait(600); log('WITHDRAWN AFTER OPENING', await press('[data-cy=cancel-queued]'), '| buttons', await buttons()); await page.click('[data-cy=conversation-menu], [aria-label="More"]', { timeout: 1500 }).catch(() => {}); await wait(500); await shot('waits-menu-W-1'); await page.keyboard.press('Escape'); await wait(1200); await look('withdrawn after opening', 'W-1'); await go('S-1'); await wait(900); log('STOP', await press('[data-cy=interrupt-session]')); await wait(2500); await look('after Stop', 'S-1'); await go('H-1'); count('still away')
        log('NETWORK BACK', sh('heal', 'network', hung)); const back = Date.now(), since = () => ((Date.now() - back) / 1000).toFixed(0) + 's', seen = {}
        await until(async () => { for (const n of names) if (!seen[n] && !heardOf(hung, of_(n)).startsWith('0')) { seen[n] = since(); log('WENT IN BY ITSELF', n, 'after', seen[n]) } return false }, 75)
        await all('back'); count('back'); await quit(); await reopen(); await wait(22000); count('opened once more'); await all('opened once more'); await end()
      }
      // A call to BroCrew on its way as the connection breaks. 1: the call is lost. 2: it was carried out and its answer is lost. 3: BroCrew was already away.
      const way = process.env.QUEUE === '1' ? 'network' : process.env.QUEUE === '2' ? 'answers' : 'door', OKBOX = 'helper-box', SPOONS = 'Count the spoons', DRAWER = 'The spoons are in the drawer'
      await begin('R-1', OK, 'R-1: hello.', 'choose-auto'); await begin('G-1', H, 'G-1: hello.', 'choose-auto'); await begin('M-1', H, 'M-1: hello.', 'choose-auto')
      const to = await page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv['R-1']); log('RECEIVER', to)
      const look = async (when) => { for (const n of ['G-1', 'M-1', 'R-1']) { await go(n); await wait(1000); log(when, n, 'head', (await head()).slice(0, 130), '| end', (await words('[data-cy=transcript]')).slice(-900)); await shot(`calls-${when.replace(/ /g, '-')}-${n}`) } }
      const count = (when) => log(when, 'THE RECEIVER GOT', 'work:', heardOf(OKBOX, SPOONS + ' there'), heardOf(OKBOX, 'This is piece'), '| message:', heardOf(OKBOX, DRAWER))
      const after = way === 'door' ? 12 : 9, job = (o) => `JOB ${JSON.stringify({ ...o, after })} THEN go.`
      if (way === 'answers') { log(sh('late', '8000')); await wait(9000) }
      await say('G-1', job({ tool: 'give_work', args: { profile: 'brobot', to, title: SPOONS, brief: SPOONS + ' there.', definition_of_done: 'Counted.' }, check: { tool: 'list_tasks', args: { state: 'all' } }, find: SPOONS }))
      await say('M-1', job({ tool: 'message_agent', args: { agent: to, text: DRAWER + '.' }, check: { tool: 'read_transcript', args: { agent: to, search: DRAWER } }, find: DRAWER + '.' }))
      // Cut once both calls were carried out here and their answers are still on their way back.
      if (way === 'answers') { const has = async (n, w) => { await go(n); return (await words('main')).includes(w) }; log('CARRIED OUT', 'work', await until(async () => /Count the spoons/.test(await page.evaluate((id) => { const e = document.querySelector(`[data-cy="open-session-${id}"]`); return (e?.closest('li') ?? e)?.innerText ?? '' }, conv['R-1'])), 60), 'message', await until(() => has('R-1', DRAWER), 8)) }
      log('BREAK', way, way === 'door' ? sh('door', hung, 'shut') : sh('hit', way, hung)); log('SENT THERE', sh('jobs', hung).split('\n').join(' ## ')); await wait(16000); await look('just after'); count('just after')
      await go('G-1'); log('NOTICED', await gone(120)); await look('away'); if (way === 'door') await wait(20000)
      log('BACK', way === 'door' ? sh('door', hung, 'open') : sh('heal', way, hung)); const back = Date.now(); await go('G-1'); log('MET', await met(150))
      const ended = async (n) => until(async () => { await go(n); return /DONE\. \[|NOT REPEATED|LEFT UNDONE|COULD NOT/.test(await words('[data-cy=transcript]')) }, 260); for (const n of ['G-1', 'M-1']) log('ITS TURN ENDS', n, await ended(n), 'after', ((Date.now() - back) / 1000).toFixed(0) + 's')
      await wait(9000); await look('ended'); count('ended'); for (const l of sh('jobs', hung).split('\n')) log('JOB', l)
      await go('G-1'); await page.getByText('Graph', { exact: true }).first().click().catch(() => {}); await wait(1500); log('GRAPH', (await main()).slice(0, 700)); await shot('calls-graph')
      await quit(); await reopen(); await wait(25000); await look('opened once more'); count('opened once more'); await end()
    }
    if (PART === 'behind') {
      // A command left in the background is stopped by the server once it notices the loss; is the agent told, and once? And commands that ended meanwhile: which time do their rows show?
      const head = async () => (await words('main')).slice(0, 230), RAN = '/home/walk/w/ran.txt', stays = P === 'claude' ? 'BACKGROUND sleep 3000 THEN go.' : 'RUN sleep 3000 THEN go.', names = ['B-1', 'B-2', 'N-1', 'T-1', 'T-2', 'T-3']
      const row = async (when, name) => { await go(name); await wait(900); const t = await words('[data-cy=transcript]'); log(when, name, 'TIMES', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=tool-entry]')].map((e) => e.innerText.replace(/\s+/g, ' ').slice(0, 130)))), '| TOLD', (t.match(/your background work there stopped|stopped your background work/g) ?? []).length, '| head', (await head()).slice(0, 120), '| end', t.slice(-420)); await shot(`behind-${when.replace(/ /g, '-')}-${name}`) }
      for (const n of names) await begin(n, H, `${n}: hello.`, 'choose-auto')
      for (const n of ['B-1', 'B-2']) { await say(n, stays); log('LEFT', n, await until(async () => /LEFT IT RUNNING|Tool answer/.test(await words('main')) && !/Active/.test(await head()), 60)) }
      for (const n of ['B-1', 'N-1']) await row('before', n)
      await say('T-3', `${P === 'claude' ? 'BACKGROUND' : 'RUN'} sleep 45; echo T-3 | tee -a ${RAN} THEN go.`)
      await say('T-2', `STEPS sleep 14; echo T-2-one | tee -a ${RAN} NEXT sleep 6; echo T-2-two | tee -a ${RAN} THEN done.`); await say('T-1', `RUN sleep 20; echo T-1 | tee -a ${RAN} THEN once.`); await wait(2500)
      log('IMPATIENT', sh('impatient', hung)); const programs = () => sh('sleepers', hung).trim(); log('SLEEPERS', programs()); log('NETWORK GOES', sh('hit', 'network', hung)); const from = Date.now(); log('NOTICED', await until(async () => /Disconnected\./.test(await head()), 150))
      log('THE SERVER STOPPED THEM', await until(async () => programs() === '0', 1500), 'after', ((Date.now() - from) / 1000).toFixed(0) + 's', 'left', programs()); await wait(5000)
      log('NETWORK BACK', sh('heal', 'network', hung)); const back = Date.now(); await go('B-2'); log('MET', 'B-2', await until(async () => !/Disconnected\.|Checking…/.test(await head()), 80)); await say('B-2', 'What now?'); await wait(4000); await row('at once', 'B-2'); await row('at once', 'B-1')
      log('WAITED', ((Date.now() - back) / 1000).toFixed(0) + 's'); await go('B-1'); log('TOLD BY ITSELF', await until(async () => /your background work there stopped/.test(await words('[data-cy=transcript]')), 90)); await wait(8000); for (const n of names) await row('later', n)
      log('HEARD', sh('heard', hung)); await say('B-1', 'And now?'); await wait(8000)
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); mark = Date.now(); ({ app, page } = await open()); await wait(50000); for (const n of names) await row('opened again', n); log('HEARD', sh('heard', hung))
      // Now BroCrew is only closed and opened again while a command it left runs.
      await begin('Q-1', H, 'Q-1: hello.', 'choose-auto'); await say('Q-1', stays); log('LEFT', 'Q-1', await until(async () => /LEFT IT RUNNING|Tool answer/.test(await words('main')) && !/Active/.test(await head()), 60)); await wait(3000)
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); await new Promise((r) => setTimeout(r, 6000)); log('SLEEPERS', programs()); mark = Date.now(); ({ app, page } = await open()); await wait(55000); await row('closed and opened', 'Q-1'); log('HEARD', sh('heard', hung)); log('EACH COMMAND RAN', sh('ran', hung).replace(/\n/g, ' ')); await end()
    }
    if (PART === 'gone') {
      // The server's program starts again while one agent works, one waits for a permission and one is idle.
      const ask = (n) => `${P === 'codex' ? 'RUN!' : 'RUN'} touch walk-note-${n}.txt THEN once.`, ALLOW = '[data-cy=permission-allow]'
      const list = async (when) => { await press('[data-cy=rail-waiting]'); await wait(1800); log(when, 'NUMBER', await page.evaluate(() => document.querySelector('[data-cy=rail-waiting]')?.innerText.replace(/\s+/g, ' '))); await page.evaluate(() => [...document.querySelectorAll('main button')].find((b) => /Work that needs you/.test(b.innerText))?.click()); await wait(700); log(when, 'WORK THAT NEEDS YOU', (await words('main')).slice(0, 900)); await shot(`gone-${when.replace(/ /g, '-')}-list`) }
      const each = async (when, names) => { for (const n of names) { await go(n); await wait(900); const t = await main(); log(when, n, t.slice(0, 150), ' … ', t.slice(-420)); await shot(`gone-${when.replace(/ /g, '-')}-${n}`) } }
      const asked = () => sh('turns', hung).split('\n').filter(Boolean).length
      const busy = async (round) => { await say('W-1', `Work on this, a slow 200 one, ${round}.`); await say('R-1', ask(round)); log('ASKS', round, await until(async () => (await page.locator(ALLOW).count()) > 0, 40)); await wait(1500) }
      await begin('W-1', H, 'Working one: hello.'); await begin('R-1', H, 'Asking one: hello.')
      await busy('open'); await list('before'); const a = asked(); log('PROGRAM STARTS AGAIN', sh('heal', 'ended', hung)); log('NOTICED', await until(async () => /turn failed|no longer|Disconnected/.test(await main()), 60)); await wait(40000); await list('open'); await each('open', ['W-1', 'R-1', 'H-1']); log('THE STAND-IN WAS ASKED', a, 'then', asked())
      await wait(20000); await say('W-1', 'Where were you?'); await wait(9000); await list('one goes on'); await say('R-1', 'And you?'); await wait(9000); await list('both go on')
      await busy('closed'); const b = asked(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('PROGRAM STARTS AGAIN', sh('heal', 'ended', hung)); await new Promise((r) => setTimeout(r, 4000)); mark = Date.now(); ({ app, page } = await open()); await wait(12000); await list('closed'); await each('closed', ['W-1', 'R-1', 'H-1'])
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); mark = Date.now(); ({ app, page } = await open()); await wait(45000); await list('opened once more'); log('THE STAND-IN WAS ASKED', b, 'then', asked()); log('MADE', sh('file', hung))
      log('LOOK', await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => /^Look$|^Open|Look at/.test(e.innerText.trim())); b?.click(); return b?.innerText ?? 'no such button' })); await wait(1500); log('LOOKED', (await main()).slice(0, 200)); await list('looked'); await end()
    }
    if (PART === 'lost') {
      // The network goes while a command runs and another agent waits for a permission; then it is back on a slow line and a person presses Check again. Last, the server's program starts again under a command.
      const ALLOW = '[data-cy=permission-allow]', head = async () => (await words('main')).slice(0, 230)
      const tools = async (when, name) => { await go(name); await wait(700); log(when, name, 'ROWS', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=tool-took], [data-cy=tool-unfinished], [data-cy=tool-amiss]')].map((e) => `${e.dataset.cy} ${e.innerText} | ${(e.closest('button') ?? e.parentElement).innerText.replace(/\s+/g, ' ').slice(0, 120)}`))), 'RUNNING', /running…/.test(await words('main')), '| end', (await words('[data-cy=transcript]')).slice(-260)); await shot(`lost-${when.replace(/ /g, '-')}-${name}`) }
      const red = async (when) => { await go('R-1'); await wait(700); log(when, 'RED LINE', JSON.stringify(await page.locator('[data-cy=session-error]').allInnerTexts()), '| cards', await page.locator(ALLOW).count(), '| end', (await main()).slice(-330)); await shot(`lost-${when.replace(/ /g, '-')}-R-1`) }
      const check = () => page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => e.innerText.trim() === 'Check again' && e.offsetParent); if (!b) return 'no such button'; b.click(); return 'pressed' })
      const gone = async (s) => until(async () => /Disconnected\./.test(await head()), s), back = async (s) => until(async () => !/Disconnected\.|Checking…/.test(await head()), s)
      await begin('C-1', H, 'Command one: hello.', 'choose-auto'); await begin('R-1', H, 'Asking one: hello.')
      await say('R-1', `${P === 'codex' ? 'RUN!' : 'RUN'} touch walk-note-lost.txt THEN once.`); log('ASKS', await until(async () => (await page.locator(ALLOW).count()) > 0, 40))
      await say('C-1', 'RUN sleep 20; echo ended >> /home/walk/w/ran.txt THEN once.'); await wait(3500); await tools('running', 'C-1')
      log('NETWORK GOES', sh('hit', 'network', hung)); log('NOTICED', await gone(150)); await shot('lost-away-C-1')
      await go('R-1'); await wait(500); log('ALLOW', await press(ALLOW)); await wait(2500); await red('away')
      await go('C-1'); await record(); log('CHECK WHILE AWAY', await check()); await wait(1000); log('A SECOND LATER', await head()); await shot('lost-checking-while-away'); await wait(33000); await recorded('away'); log('LATER', await head(), '|', await page.locator('[data-cy=send-blocked]').allInnerTexts())
      log('SLOW', sh('slow', hung, '1000')); log('NETWORK BACK', sh('heal', 'network', hung)); await record(); log('CHECK', await check()); await wait(1000); log('A SECOND LATER', await head()); await shot('lost-checking'); log('CONNECTED', await back(90)); await recorded('back'); sh('slow', hung, '0')
      await until(async () => !/Active/.test(await head()), 60); await wait(4000); await tools('back', 'C-1'); log('THE COMMAND RAN', sh('ran', hung)); await red('back')
      if (await page.locator(ALLOW).count()) { log('ALLOW', await press(ALLOW)); await wait(8000) } log('MADE', sh('file', hung)); await red('answered')
      await say('C-1', 'RUN sleep 240; echo never >> /home/walk/w/ran.txt THEN stopped.'); await wait(5000); log('PROGRAM STARTS AGAIN', sh('heal', 'ended', hung)); await wait(3000); log('CHECK', await check()); await wait(20000); await tools('stopped', 'C-1'); log('RAN', sh('ran', hung)); if (process.env.QUEUE !== '1') await end(); await begin('X-1', H, 'Next part: hello.')
    }
    if (PART === 'lost' || PART === 'kept') {
      // The network goes without a word while an agent takes two steps with words between them. What is missing, what comes back, and what the agent knows.
      const head = async () => (await words('main')).slice(0, 230), quit = async () => Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
      const is = async (when, name) => { await go(name); await wait(1200); const t = (await words('[data-cy=transcript]')).split('STEPS sleep').at(-1); log(when, name, 'BETWEEN', (t.match(/BETWEEN THE STEPS/g) ?? []).length, '| LAST ANSWER', (t.match(/BOTH STEPS ARE DONE/g) ?? []).length, '| did not finish', (t.match(/did not finish/g) ?? []).length, '| running', /running…/.test(t), '| rows', JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('[data-cy=tool-took], [data-cy=tool-unfinished]')].slice(-3).map((e) => (e.closest('button') ?? e.parentElement).innerText.replace(/\s+/g, ' ').slice(0, 110)))), '| head', (await head()).slice(0, 110), '| text', t.slice(0, 500)); await shot(`kept-${when.replace(/ /g, '-')}-${name}`) }
      const knows = async (name) => { await say(name, 'What did you do?'); log('KNOWS', name, await until(async () => /I REMEMBER/.test(await words('[data-cy=transcript]')), 60), (await words('[data-cy=transcript]')).split('I REMEMBER').at(-1).slice(0, 500)) }
      const met = async (s) => until(async () => !/Disconnected\.|Checking…/.test(await head()), s), away = async (s) => until(async () => /Disconnected\./.test(await head()), s)
      const RAN = '/home/walk/w/ran.txt', ALLOW = '[data-cy=permission-allow]', steps = (n, first, second) => `STEPS sleep ${first}; echo ${n}-one | tee -a ${RAN} NEXT sleep ${second}; echo ${n}-two | tee -a ${RAN} THEN done.`
      for (const n of ['S-1', 'S-2', 'S-3', ...(P === 'claude' ? ['W-1'] : [])]) await begin(n, H, `${n}: hello.`, 'choose-auto'); for (const n of ['A-1', 'A-2']) await begin(n, H, `${n}: hello.`)
      const own = async (when) => { await go('W-1'); await wait(900); const t = await words('[data-cy=transcript]'); log(when, 'W-1', 'LEFT IT RUNNING', (t.match(/LEFT IT RUNNING/g) ?? []).length, '| WOKEN', (t.match(/WOKEN BY MY OWN WORK/g) ?? []).length, '| text', t.split('BACKGROUND').at(-1).slice(0, 400)); await shot(`kept-${when.replace(/ /g, '-')}-W-1`) }
      const asks = async (when, name = 'A-1') => { await go(name); await wait(900); log(when, name, 'CARDS', await page.locator(ALLOW).count(), '| made', sh('file', hung), '| end', (await words('[data-cy=transcript]')).slice(-330)); await shot(`kept-${when.replace(/ /g, '-')}-${name}`) }
      // S-1 ends while the line is dead, S-2 is still at its second step when it is back, W-1 is woken by its own work and A-1 asks meanwhile.
      if (P === 'claude') { await say('W-1', `BACKGROUND sleep 30; echo W-1-behind | tee -a ${RAN} THEN go.`); await until(async () => /LEFT IT RUNNING/.test(await words('main')), 20) }
      await say('S-2', steps('S-2', 14, 104)); await say('A-1', `${P === 'codex' ? 'RUN!' : 'RUN'} touch walk-note-asks.txt THEN once. AFTER 20 seconds.`); await say('S-1', steps('S-1', 14, 6)); await wait(3000); log('NETWORK GOES', sh('hit', 'network', hung)); log('NOTICED', await away(150)); await wait(12000); log('NETWORK BACK', sh('heal', 'network', hung)); for (const n of ['S-1', 'S-2', 'A-1']) { await go(n); log('MET', n, await met(80)) } await wait(3000)
      await is('back', 'S-1'); await is('back', 'S-2'); if (P === 'claude') await own('back'); await asks('back'); log('ALLOW', await press(ALLOW)); await wait(9000); await asks('allowed')
      await go('S-2'); log('ENDS', await until(async () => /BOTH STEPS ARE DONE/.test(await words('[data-cy=transcript]')), 200)); await is('ended', 'S-2')
      // S-3 ends while the line is dead, and BroCrew is closed before it has noticed.
      await say('A-2', `${P === 'codex' ? 'RUN!' : 'RUN'} touch walk-note-quit.txt THEN once.`); log('ASKS', await until(async () => (await page.locator(ALLOW).count()) > 0, 40)); await say('S-3', steps('S-3', 14, 6)); await wait(3000); log('NETWORK GOES', sh('hit', 'network', hung)); await wait(32000); await quit(); log('NETWORK BACK', sh('heal', 'network', hung)); mark = Date.now(); ({ app, page } = await open()); await wait(9000); await go('S-3'); log('MET', 'S-3', await met(80)); await wait(3000)
      for (const n of ['S-3', 'S-1', 'S-2']) await is('opened again', n); if (P === 'claude') await own('opened again'); await asks('opened again'); await asks('opened again', 'A-2'); log('ALLOW', await press(ALLOW)); await wait(9000); await asks('answered', 'A-2')
      for (const n of ['S-1', 'S-3']) await knows(n); log('EACH COMMAND RAN', sh('ran', hung).replace(/\n/g, ' ')); await end()
    }
    if (PART === 'gone2') {
      // BroCrew opens while its server is away; the server comes back started anew, without the request a card on screen still shows. What a press on it does, and what an ordinary quit with several agents leaves.
      const ALLOW = '[data-cy=permission-allow]', ask = (n) => `${P === 'codex' ? 'RUN!' : 'RUN'} touch walk-note-${n}.txt THEN once.`, quit = async () => Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
      const card = async (when) => { await wait(700); log(when, 'CARDS', await page.locator(ALLOW).count(), '| made', sh('file', hung), '| page', (await main()).slice(0, 170), '| end', (await words('[data-cy=transcript]')).slice(-380), '| red', JSON.stringify(await page.locator('[data-cy=session-error]').allInnerTexts())); await shot(`gone2-${when.replace(/ /g, '-')}`) }
      await begin('W-1', H, 'Working one: hello.'); await begin('A-1', H, 'Asking one: hello.')
      // The server is away as BroCrew opens, and then no longer knows the request.
      await say('A-1', ask('gone')); log('ASKS', await until(async () => (await page.locator(ALLOW).count()) > 0, 40)); await quit(); log('SERVER AWAY', sh('door', hung, 'shut')); mark = Date.now(); ({ app, page } = await open()); await wait(3000); await go('A-1'); log('THE CONVERSATION OPENS AFTER', await until(async () => (await page.locator('[data-cy=transcript]').count()) > 0, 150)); await card('server away'); log('PROGRAM STARTS AGAIN', sh('heal', 'ended', hung)); log('SERVER BACK', sh('door', hung, 'open')); await wait(95000); await card('server back'); log('WAITING ON YOU SAYS', await page.evaluate(() => document.querySelector('[data-cy=rail-waiting]')?.innerText.replace(/\s+/g, ' '))); log('ALLOW', await press(ALLOW)); await wait(600); await card('at once after the press'); await wait(12000); await card('later')
      log('CHECK AGAIN', await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => e.innerText.trim() === 'Check again' && e.offsetParent); b?.click(); return b ? 'pressed' : 'no such button' })); await wait(8000); await card('checked again'); await say('A-1', 'Go on.'); await wait(12000); await card('goes on'); await end()
    }
    if (PART === 'question') {
      // An agent asks the person with BroCrew's own question while the line is dead; then the same with an ordinary quit while a question waits.
      const head = async () => (await words('main')).slice(0, 230), met = async (s) => until(async () => !/Disconnected\.|Checking…/.test(await head()), s)
      const state = async (when) => { await go('Q-1'); await wait(900); const t = (await words('[data-cy=transcript]')).split('ASK AFTER').at(-1); log(when, 'ASKING…', (t.match(/asking…/g) ?? []).length, '| INTERRUPTED', (t.match(/call was interrupted/g) ?? []).length, '| ASKED', (t.match(/Answer \d+\. ASKED/g) ?? []).length, '| options', await page.locator('[data-cy=question-option]').count(), '| waiting', await page.evaluate(() => document.querySelector('[data-cy=rail-waiting]')?.innerText.replace(/\s+/g, ' ')), '| text', t.slice(0, 700)); await shot(`question-${when.replace(/ /g, '-')}`) }
      const reply = async () => page.evaluate(() => { const o = [...document.querySelectorAll('[data-cy=question-option]')].find((e) => /Rye/.test(e.innerText)); if (!o) return 'no option'; (o.querySelector('input') ?? o).click(); return 'chosen' }).then(async (did) => { await wait(600); return did + ' / ' + (await page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=question-send]')].find((e) => e.offsetParent && !e.disabled); if (!b) return 'no send button'; b.click(); return b.innerText.trim() })) })
      await begin('Q-1', H, 'Q-1: hello.', 'choose-auto'); await begin('W-1', H, 'W-1: hello.')
      await say('Q-1', 'ASK AFTER 12 seconds, please.'); await wait(3000); log('NETWORK GOES', sh('hit', 'network', hung)); log('NOTICED', await until(async () => /Disconnected\./.test(await head()), 150)); await wait(8000); await state('away'); log('NETWORK BACK', sh('heal', 'network', hung)); log('MET', await met(90)); const back = Date.now()
      log('ASKED AGAIN AFTER', await until(async () => (await page.locator('[data-cy=question-option]').count()) > 0, 150), 'of', ((Date.now() - back) / 1000).toFixed(1) + 's'); await state('back')
      log('WHAT THE AGENT READ', sh('turns', hung).split('\n').length, sh('tries', hung))
      // An ordinary quit while this question waits.
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); await new Promise((r) => setTimeout(r, 4000)); mark = Date.now(); ({ app, page } = await open()); await wait(9000); await state('after a quit'); log('REPLY', await reply()); await wait(12000); await state('answered'); log('ON THE SERVER', sh('tries', hung)); await end()
    }
    if (PART === 'rules') {
      // "Always allow" in a conversation on the server: what the one list shows of it, and whether Remove takes it back.
      const places = async () => page.locator('[data-cy=kept-rules-place]').allInnerTexts().then((all) => JSON.stringify(all.map((t) => t.replace(/\s+/g, ' ').trim())).slice(0, 1200)).catch((e) => String(e).slice(0, 80))
      const details = async () => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(1500); const did = await page.evaluate((p) => { const b = [...document.querySelectorAll('[data-cy=provider-details]')].find((e) => e.offsetParent); b?.click(); return b ? 'opened' : 'no Details' }, P); await wait(700); return did }
      const closed = async () => { await page.keyboard.press('Escape'); await wait(500) }
      const read = async () => until(async () => { const t = await places(); return t.length > 4 && !/Checking…/.test(t) }, 45)
      if (process.env.QUEUE === '1') {
        // The released program still runs a turn there when the next version opens.
        await say('H-1', 'Busy 1, a slow 120 one.'); await wait(1500); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); appDir = join(here, 'apps/desktop'); mark = Date.now(); ({ app, page } = await open()); await wait(5000)
        log('DETAILS', await details(), 'read', await read()); log('PLACES WITH THE RELEASED PROGRAM', await places()); await shot('rules-older-program'); await closed(); await begin('N-1', H, 'New one: hello.')
      } else {
        const ask = P === 'codex' ? 'RUN! touch kept-a.txt THEN once.' : 'RUN npm run made-up THEN once.', card = () => page.locator('[data-cy=permission-card]').last().innerText({ timeout: 3000 }).then((t) => t.replace(/\s+/g, ' ').slice(0, 700), () => 'no card')
        const always = async () => page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=permission-allow_always]')].at(-1); if (!b) return 'no such button'; b.click(); return 'pressed' })
        const open_ = () => page.locator('[data-cy=permission-allow], [data-cy=permission-deny]').count()
        await begin('R-1', H, ask); log('ASKS', await until(async () => (await open_()) > 0, 40), await card()); await shot('rules-asks'); log('ALWAYS ALLOW', await always()); await wait(P === 'codex' ? 14000 : 6000); log('AFTER', (await main()).slice(-300)); log('ON THE SERVER', sh('rules', hung))
        await say('R-1', ask); await wait(P === 'codex' ? 14000 : 6000); log('ASKED AGAIN WHILE KEPT', await open_())
        log('DETAILS', await details(), 'read', await read()); log('PLACES', await places()); await page.locator('[data-cy=kept-rules]').scrollIntoViewIfNeeded().catch(() => {}); await shot('rules-listed')
        log('REMOVE', await page.evaluate((box) => { const place = [...document.querySelectorAll('[data-cy=kept-rules-place]')].find((e) => e.innerText.includes(box)); const b = place?.querySelector('[data-cy=kept-rule-remove]'); b?.click(); return b ? 'pressed' : 'none' }, H)); await wait(4000); log('PLACES AFTER', await places()); await shot('rules-removed'); log('ON THE SERVER', sh('rules', hung))
        await closed(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); mark = Date.now(); ({ app, page } = await open()); await wait(4000)
        await begin('R-2', H, ask.replace('once', 'after removing')); log('ASKS AFTER REMOVING', await until(async () => (await open_()) > 0, 40), await card()); await shot('rules-asks-again')
        log('SERVER OFF', sh('door', hung, 'shut')); log('DETAILS', await details(), 'read', await read()); log('PLACES WITH THE SERVER OFF', await places()); await shot('rules-server-off'); sh('door', hung, 'open')
      }
      await end()
    }
    if (PART === 'folder') {
      // A conversation on the server with nothing typed as its folder: where its agent works, and what is left after Remove and after the help page's commands.
      const empty = async (name, text) => {
        const before = new Set(await ids()); await press('[data-cy=new-conversation]'); await until(async () => (await page.locator('[data-cy=model-picker-face]').count()) > 0, 60); const took = await pick(H); await wait(600)
        await page.locator('[data-cy=prompt-input]').first().fill(text); await press('[data-cy=choose-auto]'); await wait(300); const field = page.locator('[data-cy=server-folder]').first(); await field.fill('')
        log('THE FIELD', took, 'value', JSON.stringify(await field.inputValue()), 'says', await field.getAttribute('placeholder')); await shot('folder-field')
        await until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled()), 60); await press('[data-cy=send-prompt]'); await until(async () => (conv[name] = (await ids()).find((id) => !before.has(id))) !== undefined, 40); await wait(P === 'codex' ? 20000 : 10000); log('STARTED', name, await main())
      }
      await empty('E-1', 'RUN echo made-up-work > made-by-the-agent.txt; pwd THEN say where.'); await shot('folder-conversation'); log('MADE', sh('made', hung))
      await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(1500); log('ROWS', (await rows(P)).join(' || ').slice(0, 500))
      const button = (c) => page.evaluate(([c, box]) => { const e = [...document.querySelectorAll('[data-cy=provider-connection]')].find((x) => x.textContent.includes(box))?.querySelector(`[data-cy=${c}]`); if (!e) return 'none'; e.click(); return 'ok' }, [c, H])
      log('REMOVE', await button('server-remove')); await wait(700); log('ASKED', await page.locator('[data-cy=server-remove-confirmation]').allInnerTexts()); await shot('folder-remove-asks'); log('CONFIRM', await button('server-remove-confirm')); await wait(9000); log('ROWS AFTER', (await rows(P)).join(' || ').slice(0, 500), '|', await page.locator('[data-cy=server-remove-said]').allInnerTexts())
      log('AFTER REMOVE', sh('made', hung)); log('THE COMMANDS', sh('wipe', hung)); log('AFTER THE COMMANDS', sh('made', hung)); await end()
    }
    if (PART === 'older') {
      // An agent works on the server with the released version's program; the next version opens and starts new conversations on that program.
      const version = () => sh('version', hung), old = version(), which = () => (version() === old ? 'OLD program' : 'NEW program')
      const list = async () => { await press('[data-cy=new-conversation]'); await until(async () => (await face()).includes(H) && !/Checking/.test(await face()), 40); await press('[data-cy=model-picker-face]'); await wait(900); const t = await page.evaluate(() => [...document.querySelectorAll('[data-cy=model-picker-row]')].map((e) => e.dataset.model).join(', ')); await page.keyboard.press('Escape'); await wait(300); return t }
      log('THE RELEASE', old, '| models', await list(), '| skills', sh('skills', hung)); await say('H-1', 'Busy 1, a slow 170 one.'); await wait(1500); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
      appDir = join(here, 'apps/desktop'); mark = Date.now(); ({ app, page } = await open()); await wait(5000); await press('[data-cy=new-conversation]'); await wait(6000); log('START PAGE', which(), await face(), '| send', await page.locator('[data-cy=send-prompt]').first().isEnabled().catch(() => null), '|', (await main()).slice(0, 200)); await shot('older-start-page')
      log('MODELS', which(), await list()); await begin('N-1', H, 'New one: hello.'); log('PROGRAM', which()); await shot('older-new-conversation')
      await begin('N-2', H, P === 'claude' ? 'RUN echo new >> /home/walk/w/ran.txt THEN new two.' : 'New two: hello.', 'choose-auto'); if (P === 'codex') { await say('N-2', 'CALL list_agents {}'); await wait(14000) } else await wait(5000)
      log('A TOOL', which(), (await words('[data-cy=transcript]')).slice(-420), '| ran', sh('ran', hung)); log('SKILLS', sh('skills', hung))
      // Hands over a file as a person does; the picker's own window is answered for them.
      const { writeFileSync } = await import('node:fs'); writeFileSync('/tmp/walk-note.txt', 'A made-up note.\n'); await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['/tmp/walk-note.txt'] }) })
      await go('N-2'); await page.locator('[data-cy=prompt-input]').first().fill('Read the note, please.'); log('ATTACH', await press('[data-cy=attach-path]')); await wait(1500); log('ATTACHED', await page.locator('[data-cy=attachment-chip]').allInnerTexts()); await press('[data-cy=send-prompt]'); await wait(P === 'codex' ? 14000 : 6000)
      log('THE FILE', which(), sh('file', hung), '|', (await words('[data-cy=transcript]')).slice(-330)); await shot('older-file'); await say('N-1', 'New one again.'); await wait(12000); log('SECOND MESSAGE', which(), (await words('[data-cy=transcript]')).slice(-240))
      log('SETTINGS', await (async () => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(1500); return (await rows(P)).filter((x) => x.includes(H)).join(' | ').slice(0, 200) })())
      await go('H-1'); log('THE FIRST ONE ENDS', await until(async () => /Answer \d+\. I see[^]*Busy 1/.test((await words('[data-cy=transcript]')).split('Show what was sent').at(-1)), 200), which())
      await press('[data-cy=new-conversation]'); await wait(1000); log('REPLACED ONCE QUIET', await until(async () => version() !== old, 60)); await wait(6000); log('MODELS', which(), await list())
      await go('N-1'); await page.locator('[data-cy=prompt-input]').first().fill('On the new program.'); log('SEND IS FREE AFTER', await until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled()), 90)); await shot('older-carries-on'); await say('N-1', 'On the new program.'); await wait(14000); log('CARRIES ON', which(), (await words('[data-cy=transcript]')).slice(-330)); await begin('N-3', H, 'New on the new program: hello.')
      for (const n of ['H-1', 'N-1', 'N-2', 'N-3']) { await go(n); await wait(700); log(n, 'turn failed', ((await words('[data-cy=transcript]')).match(/turn failed/g) ?? []).length) } await end()
    }
    if (PART === 'busy') {
      // Agents on the server work without a pause across an update: what a person can still do there, and when the older program goes.
      const version = () => sh('version', hung), old = version(), since = () => ((Date.now() - mark) / 1000).toFixed(0) + ' s', which = () => (version() === old ? 'OLD program' : 'NEW program')
      const page_ = async (what) => { await press('[data-cy=rail-settings]'); await wait(900); await press('[data-cy=new-conversation]'); await wait(6000); log(what, since(), which(), '| face', await face(), '| send', await page.locator('[data-cy=send-prompt]').first().isEnabled().catch(() => null), '|', (await main()).slice(0, 260)); await shot(`busy-${what.replace(/[^a-z]+/gi, '-')}`) }
      const row_ = async (what) => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(900); await page.evaluate(() => document.querySelectorAll('[data-cy=server-check]').forEach((e) => e.click())); await wait(5000); log(what, since(), which(), '|', (await rows(P)).filter((x) => x.includes(H)).join(' | ').slice(0, 230)); await shot(`busy-${what.replace(/[^a-z]+/gi, '-')}`) }
      await begin('H-2', H, 'The second one: hello.')
      await say('H-1', 'Busy 1, a slow 70 one.'); await wait(1500); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
      appDir = join(here, 'apps/desktop-next'); mark = Date.now(); ({ app, page } = await open()); await wait(5000); log('OPENED', which())
      await page_('START PAGE WHILE BUSY'); await row_('SETTINGS WHILE BUSY')
      await say('H-2', 'Busy 2, a slow 70 one.'); await wait(4000); log('AN OPEN CONVERSATION STILL TAKES WORDS', since(), which(), (await main()).slice(0, 130))
      await page_('START PAGE STILL BUSY'); const free = await until(async () => /answered/.test(sh('answers', hung).split('|').at(-1) ?? '') && !/holding/.test(sh('answers', hung).split('|').at(-1) ?? ''), 150); log('ALL ANSWERED', free, since(), which())
      const start = Date.now(); while (Date.now() - start < 65000 && version() === old) await wait(1000); log('LEFT ALONE FOR', ((Date.now() - start) / 1000).toFixed(0) + ' s', which()); await go('H-1'); await wait(3000); log('A CONVERSATION OPENED', which())
      await say('H-1', 'Small words.'); await wait(9000); log('A MESSAGE SENT AND ANSWERED', which(), (await words('[data-cy=transcript]')).slice(-120)); await page_('START PAGE WHEN FREE'); log('PROGRAM', which()); await wait(4000); log('PROGRAM', which()); await page_('START PAGE ONCE MORE')
      for (const n of ['H-1', 'H-2']) { await go(n); await wait(800); const t = await words('[data-cy=transcript]'); log(n, 'turn failed', (t.match(/turn failed/g) ?? []).length, '|', t.slice(-170)) }
      await end()
    }
    if (PART === 'early') {
      // A person writes to a conversation on the server right after opening the next version, while the program there is still to be replaced.
      const OLD = appDir, NEXT = join(here, 'apps/desktop-next'), ms = process.env.DELAY ?? '0', version = () => sh('version', hung), old = version()
      const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }, since = () => ((Date.now() - mark) / 1000).toFixed(1) + 's'
      await begin('A-1', H, 'The careful one: hello.', 'choose-auto'); if (ms !== '0') log('SLOW', sh('slow', hung, ms)); let i = 0
      for (const after of process.env.QUEUE === '1' ? [500, 700, 850, 1000, 1150, 1300, 1450, 1600] : ms === '0' ? [0, 700, 1500, 2500, 4000] : [500, 4000, 9000, 16000, 25000]) {
        i += 1; const said = P === 'claude' ? `RUN echo ${i} >> /home/walk/w/ran.txt THEN early ${i}, a slow 45 one.` : `Early ${i}, a slow 45 one.`, key = new RegExp(`early ${i}, a slow`, 'i')
        await quit(); appDir = NEXT; mark = Date.now(); ({ app, page } = await open()); const shown = since(); await wait(after); await record()
        log(`TRY ${i}`, '| window', shown, '| written', since(), await say('A-1', said)); let replaced = null, last = ''
        for (const end = Date.now() + (process.env.QUEUE === '1' ? 66000 : 110000); Date.now() < end; ) {
          if (replaced === null && version() !== old) { replaced = since(); log(`TRY ${i}`, 'PROGRAM REPLACED at', replaced) }
          const t = await words('main'), head = t.slice(0, 190), now = [/Disconnected\./.test(head) ? 'Disconnected' : /Checking…/.test(head) ? 'Checking' : /Starting/.test(head) ? 'Starting' : / Active/.test(head) ? 'Active' : 'Idle', 'in transcript ' + (await page.locator('[data-cy=user-message]').allInnerTexts()).filter((x) => key.test(x)).length, 'in box ' + key.test(await page.locator('[data-cy=prompt-input]').first().inputValue().catch(() => page.locator('[data-cy=prompt-input]').first().innerText().catch(() => ''))), 'failed ' + (t.match(/turn failed/g) ?? []).length].join(', ')
          if (now !== last) { log(`TRY ${i}`, since(), now); last = now } await wait(700)
        }
        const t = await words('[data-cy=transcript]'); log(`TRY ${i}`, 'THE END OF IT', t.slice(-420)); await shot(`early-${i}`); await recorded(`early ${i}`)
        log(`TRY ${i}`, 'ASKED OF THE MODEL', sh('turns', hung).split('\n').filter((l) => key.test(l.slice(l.lastIndexOf('",')))).length, 'times | ran', (sh('ran', hung).match(new RegExp(`^${i}$`, 'gm')) ?? []).length, 'times | program', version() === old ? 'NOT replaced' : 'replaced')
        await quit(); appDir = OLD; mark = Date.now(); ({ app, page } = await open()); log('BACK', i, await until(async () => version() === old, 120)); await wait(4000)
      }
      await quit(); log('THE END'); process.exit(0)
    }
    if (PART === 'many') {
      // Many agents finish while BroCrew is closed. The server is out of reach as the next version opens; then a check finds it back and asks for all of them at once.
      const count = Number(process.env.QUEUE), names = ['H-1'], ms = process.env.DELAY ?? '0'
      for (let i = 2; i <= count; i++) { names.push(`H-${i}`); await begin(`H-${i}`, H, `Number ${i}: hello.`) }
      const old = sh('version', hung); for (const n of names) await say(n, `Waits here ${n}, a slow 45 one.`); await wait(1500)
      const open_ = async () => page.evaluate((ids_) => ids_.filter((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return /active/i.test((s?.closest('li') ?? s)?.innerText ?? '') }).length, names.map((n) => conv[n]))
      log('WORKING AT THE QUIT', await open_(), 'of', count); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); await new Promise((r) => setTimeout(r, 55000)); log('ANSWERED THERE', sh('turns', hung).split('\n').filter((l) => /Waits here[^"]*"\]$/.test(l.trim())).length, 'of', count)
      if (ms !== '0') log('SLOW', sh('slow', hung, ms)); sh('door', hung, 'shut'); appDir = join(here, 'apps/desktop-next'); mark = Date.now(); ({ app, page } = await open()); await wait(5000)
      await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(900); log('OPEN BEFORE THE CHECK', await open_()); sh('door', hung, 'open'); await wait(1000)
      const from = Date.now(), at_ = () => ((Date.now() - from) / 1000).toFixed(1) + 's'; log('CHECKED', await page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=server-check]')]; b.forEach((e) => e.click()); return b.length }))
      let last = null, replaced = null; while (Date.now() - from < 110000 && (replaced === null || Date.now() - from < 60000)) { const n = await open_(); if (n !== last) { log('STILL WAITING FOR THEIR ANSWER', n, 'at', at_()); last = n } if (replaced === null && sh('version', hung) !== old) { replaced = at_(); log('PROGRAM REPLACED at', replaced) } await wait(400) }
      let got = 0; for (const n of names) { await go(n); await wait(500); const t = await words('[data-cy=transcript]'); const has = /Answer \d+\. I see/.test(t.slice(t.lastIndexOf('Waits here ' + n + ', a slow 45 one. Show'))); got += has ? 1 : 0; if (!has) log('NO ANSWER', n, t.slice(-200)) }
      log('ANSWERS', got, 'of', count); await shot('many'); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('THE END'); process.exit(0)
    }
    if (/^(stuck|frozen|idle)$/.test(PART)) {
      const OLD = appDir, NEXT = join(here, 'apps/desktop-next'), version = () => sh('version', hung), old = version(), ms = process.env.DELAY ?? '0'
      const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }, since = () => ((Date.now() - mark) / 1000).toFixed(1) + 's'
      const row_ = async () => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(900); return (await rows(P)).filter((x) => x.includes(H)).join(' | ').slice(0, 260) }
      const check = async () => page.evaluate((H) => { const e = [...document.querySelectorAll('[data-cy=provider-connection]')].find((x) => x.textContent.includes(H)); const b = e?.querySelector('[data-cy=server-check]') ?? document.querySelector('[data-cy=server-check]'); b?.click(); return b ? 'pressed' : 'no button' }, H)
      const seen = async (n) => { await go(n); await wait(800); const t = await words('[data-cy=transcript]'); return `${n}: ${/Answer \d+\. I see/.test(t.slice(t.lastIndexOf(`Waits here ${n}, a slow 8 one. Show`))) ? 'ANSWER THERE' : 'no answer'}${/turn failed/.test(t) ? ', turn failed' : ''} | ${(await main()).slice(0, 150)}` }
      if (PART === 'idle' && process.env.QUEUE === '1') {
        if (ms !== '0') log('SLOW', sh('slow', hung, ms))
        const base = [join(here, 'other/apps/desktop'), join(here, 'other/apps/desktop-next')], fix = [OLD, NEXT], took = { without: [], with: [] }
        for (let i = 1; i <= Number(process.env.TRIES ?? 6); i++) for (const [name, pair] of i % 2 ? [['without', base], ['with', fix]] : [['with', fix], ['without', base]]) {
          for (const [k, dir] of pair.entries()) {
            await quit(); const was = version(); appDir = dir; mark = Date.now(); ({ app, page } = await open()); const at0 = Date.now()
            const changed = await until(async () => version() !== was, 90); if (k === 1) { took[name].push(((Date.now() - at0) / 1000).toFixed(1)); log('ORDINARY UPDATE', name, 'the fix', changed) } await wait(2500)
          }
        }
        log('ALL', JSON.stringify(took)); await quit(); log('THE END'); process.exit(0)
      }
      if (PART === 'idle') {
        if (ms !== '0') log('SLOW', sh('slow', hung, ms))
        for (let i = 1; i <= 4; i++) {
          await quit(); appDir = NEXT; mark = Date.now(); ({ app, page } = await open()); const shown = since()
          const replaced = await until(async () => version() !== old, 90); log('NOTHING WAITING', i, '| window', shown, '| program replaced', replaced, 'whole', since()); await wait(3000)
          await quit(); appDir = OLD; mark = Date.now(); ({ app, page } = await open()); log('BACK', i, await until(async () => version() === old, 90)); await wait(3000)
        }
        await quit(); log('THE END'); process.exit(0)
      }
      await begin('H-2', H, 'The second one: hello.')
      for (const n of ['H-1', 'H-2']) await say(n, `Waits here ${n}, a slow 8 one.`)
      await wait(1500); await quit(); await new Promise((r) => setTimeout(r, 13000)); log('ON THE SERVER', sh('answers', hung))
      if (PART === 'stuck') log('ONE IS STUCK', sh('stuck', hung)); else log('FROZEN', sh('hit', 'program', hung))
      appDir = NEXT; mark = Date.now(); ({ app, page } = await open()); let when = null
      for (const s of [8, 25, 45, 75]) { while (Date.now() < mark + s * 1000) { if (when === null && version() !== old) { when = since(); log('PROGRAM REPLACED at', when) } await wait(500) } log(`AFTER ${s} s`, await seen('H-1'), '||', await seen('H-2')) }
      log('ROW', await row_()); log('CHECK AGAIN', await check(), since()); await wait(3000); await shot(`${PART}-checking`)
      for (let i = 0; i < 80 && when === null; i++) { if (version() !== old) { when = since(); log('PROGRAM REPLACED at', when) } await wait(500) }
      log('ROW LATER', since(), await row_()); await shot(`${PART}-row`); log('CONVERSATIONS', await seen('H-1'), '||', await seen('H-2')); await shot(`${PART}-conversation`)
      if (when === null) { log('SERVICE RESTARTED', sh('restart', hung)); await wait(4000); log('ROW', await row_()); log('CHECK AGAIN', await check()); log('PROGRAM', await until(async () => version() !== old, 60)); await wait(8000); log('ROW', await row_()); log('CONVERSATIONS', await seen('H-1'), '||', await seen('H-2')) }
      for (const n of ['H-1', 'H-2']) { await say(n, `Afterwards ${n}.`); log('SENT AFTERWARDS', n, await until(async () => { const t = await words('[data-cy=transcript]'); const i = t.lastIndexOf(`Afterwards ${n}. Show`); return i >= 0 && /Answer \d+\. I see/.test(t.slice(i)) }, 40)) }
      await quit(); log('THE END'); process.exit(0)
    }
    if (PART === 'network') {
      // The start page notices that its server is gone; then the network is back. What does the page say, and when can a conversation start there?
      const now = async () => `${await face()} | send ${await page.locator('[data-cy=send-prompt]').first().isEnabled().catch(() => null)} | check ${await page.locator('[data-cy=notice-fix]').count()} | ${(await main()).slice(0, 230)}`
      const fill = async () => { await page.locator('[data-cy=prompt-input]').first().fill('Back again: hello.', { timeout: 5000 }).catch(() => {}); if (await page.locator('[data-cy=server-folder]').count()) await page.locator('[data-cy=server-folder]').first().fill('/home/walk/w') }
      await press('[data-cy=new-conversation]'); await wait(3000); await fill(); log('BEFORE', await now()); log('DROPPED', sh('hit', 'network', hung)); await press('[data-cy=send-prompt]'); await wait(6000); log('CANCEL', await cancel())
      log('NOTICED', await until(async () => /Disconnected|can.t|reach/i.test(await words('main')), 65), await now())
      if (!/Disconnected|can.t|reach/i.test(await words('main'))) { await press('[data-cy=rail-settings]'); await wait(1500); await press('[data-cy=new-conversation]'); log('OPENED DURING THE OUTAGE', await until(async () => /Disconnected\./.test(await words('main')), 100)); await fill(); log('NOTICED THEN', await now()) }
      await shot('network-gone'); await page.locator('[data-cy=server-folder]').first().click().catch(() => {}); await page.keyboard.type('x'); await record(); await wait(40000); await recorded('gone for 40 s more')
      const caret = async () => page.evaluate(() => `caret in ${document.activeElement?.dataset?.cy ?? document.activeElement?.tagName}, folder ${document.querySelector('[data-cy=server-folder]')?.value}`)
      log('STILL GONE', await caret(), '|', await now()); await record(); log('BACK', sh('heal', 'network', hung)); const back = Date.now(), at_ = () => ((Date.now() - back) / 1000).toFixed(0) + ' s'
      for (const s of [5, 20, 40, 65, 95]) { await wait(Math.max(0, back + s * 1000 - Date.now())); log('PAGE LEFT ALONE', at_(), await now()) }
      await recorded('left alone'); log('CARET', await caret())
      await shot('network-left-alone'); await press('[data-cy=rail-settings]'); await wait(1500); await press('[data-cy=new-conversation]'); await wait(4000); await fill(); log('PAGE OPENED ANEW', at_(), await now()); await wait(12000); log('PAGE OPENED ANEW', at_(), await now()); await shot('network-opened-anew')
      log('CHECK AGAIN', await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => /^Check again$/.test(e.innerText.trim())); b?.click(); return b ? 'pressed' : 'no such button' })); await wait(8000); await fill(); await wait(300); log('AFTER THE CHECK', at_(), await now())
      log('START', await press('[data-cy=send-prompt]'), await until(async () => /Answer \d+\./.test(await words('main')), 40)); await shot('network-the-end'); await end()
    }
    if (PART === 'recorded') {
      // Work given to an idle, open conversation: once as usual, once with the link lost before the server answers.
      const to = await page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv['H-1'])
      const give = (title, brief) => say('G-1', `CALL give_work ${JSON.stringify({ profile: 'brobot', to, title, brief, definition_of_done: 'Counted.' })}`)
      const both = async (when) => { for (const n of ['H-1', 'G-1']) { await go(n); await wait(1200); const t = await words('main'); log(when, n, t.slice(0, 130), ' … ', t.slice(-1100)); await shot(`recorded-${when.replace(/ /g, '-')}-${n}`) } }
      const board = async (when) => { await go('G-1'); await wait(500); await press('[data-cy=conversation-graph-tab], [data-cy=tab-graph]'); await page.getByText('Graph', { exact: true }).first().click().catch(() => {}); await wait(1500); log(when, 'GRAPH', (await main()).slice(0, 900)); await shot(`recorded-${when.replace(/ /g, '-')}-graph`); await page.getByText('Conversation', { exact: true }).first().click().catch(() => {}); await wait(400) }
      if (process.env.QUEUE === '2') {
        // Giver and receiver on one server: the work waits for a busy conversation, arrives, and the link is lost before the server's answer.
        log('SLOW', sh('slow', hung, '5000')); await wait(6000); await say('H-1', 'Look out first, a slow 60 one.'); log('BUSY', await until(async () => /holding/.test(sh('answers', hung).split('|').at(-1)), 40))
        await give('A job cut off', 'Count the folders.'); log('GIVER DONE', await until(async () => /held for brobot/.test(await main()) && !/working…/.test(await main()), 50)); await both('WAITING')
        log('ARRIVED THERE', await until(async () => /This is piece/.test(sh('turns', hung)), 90), sh('answers', hung)); log('NETWORK', sh('hit', 'network', hung)); log('GONE AFTER', await until(async () => /Disconnected/.test(await main()), 90)); await wait(3000); await both('CUT OFF')
        log('SLOW', sh('slow', hung, '0')); log('NETWORK', sh('heal', 'network', hung)); await wait(75000); await both('BACK AFTER A MINUTE')
        await say('H-1', 'Any news?'); await wait(15000); await both('ASKED'); { const t = sh('turns', hung); log('THERE', t.split('\n').map((l) => l.slice(0, 700)).join(' ## ').slice(-6000)) } await end()
      }
      await go('H-1'); await wait(1500); await go('G-1')
      await give('An ordinary job', 'Count the files.'); await wait(3000); await go('H-1'); await record(); await wait(9000); await recorded('ORDINARY'); await both('ORDINARY'); await board('ORDINARY')
      await wait(4000); freeze(); await go('G-1'); await give('A job cut off', 'Count the folders.'); await wait(5000); await both('BEING SENT'); log('DOOR', sh('door', hung, 'shut')); const from = Date.now()
      await go('G-1'); log('TOLD AFTER', await until(async () => /could not be confirmed|may have arrived|nothing was done|cannot be reached/.test(await main()), 60), ((Date.now() - from) / 1000).toFixed(1)); await both('CUT OFF'); await board('CUT OFF')
      thaw(); await wait(1500); log('DOOR', sh('door', hung, 'open')); await wait(50000); await both('BACK AFTER 50 s'); await board('BACK AFTER 50 s'); log('THERE', sh('turns', hung).split('\n').filter((l) => /Count the/.test(l)).length, 'turns with a brief'); log(sh('turns', hung).slice(-1500))
      await go('G-1'); await say('G-1', `CALL message_agent ${JSON.stringify({ agent: to, text: 'Any news on the folders?' })}`); await wait(12000); await both('ASKED'); log('THERE', sh('turns', hung).split('\n').filter((l) => /Count the folders/.test(l)).length, 'turns with the second brief')
      await end()
    }
    if (PART === 'given') {
      // Another agent gave the work; its agent finishes while BroCrew is closed, and a check replaces the program there.
      const old = sh('version', hung), to = await page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv['H-1'])
      const both = async (when) => { for (const n of ['H-1', 'G-1']) { await go(n); await wait(900); const t = await words('main'); log(when, n, t.slice(0, 130), ' … ', t.slice(-900)); await shot(`given-${when.replace(/ /g, '-')}-${n}`) } }
      await say('G-1', `CALL give_work ${JSON.stringify({ profile: 'brobot', to, title: 'A made-up job', brief: 'Count the files, a slow 8 one.', definition_of_done: 'Counted, a slow 8 one.' })}`)
      log('WORKING THERE', to, await until(async () => /holding/.test(sh('answers', hung).split('|').at(-1)), 40)); await both('BEFORE')
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); await new Promise((r) => setTimeout(r, 13000)); log('ON THE SERVER', sh('answers', hung), '|', process.env.AWAY === 'no' ? 'in reach' : sh('door', hung, 'shut'))
      appDir = join(here, 'apps/desktop-next'); mark = Date.now(); ({ app, page } = await open()); if (process.env.AWAY !== 'no') { await wait(6000); sh('door', hung, 'open'); await wait(1000)
      await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(900)
      log('CHECKED IN SETTINGS', await page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=server-check]')]; b.forEach((e) => e.click()); return b.length })); }
      await wait(9000); await both('AFTER 9 s')
      await wait(45000); await both('AFTER A MINUTE'); log('PROGRAM', sh('version', hung) === old ? 'not replaced' : 'replaced')
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('THE END'); process.exit(0)
    }
    if (PART === 'update') {
      // The agent finishes on the server while BroCrew is closed; then another version of BroCrew is opened.
      const OLD = appDir, NEXT = join(here, 'apps/desktop-next'), QUEUE = process.env.QUEUE === '1', ms = process.env.DELAY ?? '0'
      const version = () => sh('version', hung), old = version(); log('VERSION', old); if (ms !== '0') log('SLOW', sh('slow', hung, ms))
      const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }
      for (let i = 1; i <= Number(process.env.TRIES ?? 5); i++) {
        const said = `Try ${i} words, a slow 8 one.`; await say('H-1', said); await wait(1500)
        if (ms !== '0') log('WORKING THERE', await until(async () => /holding/.test(sh('answers', hung).split('|').at(-1)), 80))
        if (QUEUE) { await say('H-1', `Queued ${i} words.`); await wait(500) }
        log('BEFORE', i, (await main()).slice(0, 110)); await quit(); await new Promise((r) => setTimeout(r, 13000)); log('ON THE SERVER', i, sh('answers', hung))
        // Out of reach for a moment while the next version opens; then a person checks the server in Settings, or on the start page.
        const AWAY = process.env.AWAY ?? ''; if (AWAY) log('OUT OF REACH', sh('door', hung, 'shut'))
        appDir = NEXT; mark = Date.now(); ({ app, page } = await open()); await record()
        if (AWAY) {
          await wait(6000); log('IN REACH AGAIN', sh('door', hung, 'open')); await wait(1000)
          if (AWAY === 'settings') { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${P}]`); await wait(900); log('CHECKED IN SETTINGS', await page.evaluate(() => { const b = [...document.querySelectorAll('[data-cy=server-check]')]; b.forEach((e) => e.click()); return b.length })); await wait(1500) }
          if (AWAY === 'page') { await press('[data-cy=new-conversation]'); await wait(1500); log('CHECKED ON THE START PAGE', await press('[data-cy=notice-fix]')); await wait(1500) }
          await wait(6000); await go('H-1')
        }
        const last = async () => { const t = await words('[data-cy=transcript]'); return t.slice(t.indexOf(said) + said.length) }
        const told = await until(async () => /Answer \d+\. I see|turn failed|error|refused/i.test(await last()), 60); await wait(6000)
        const t = await words('[data-cy=transcript]'), own = t.slice(t.indexOf(said)), answer = /Answer \d+\. I see[^]*?Try/.test(own.replace(said, ''))
        log('TRY', i, answer && !/turn failed/.test(own) ? 'ANSWERED' : 'LOST', 'after', told, '| program', version() === old ? 'not replaced' : 'replaced', '|', (await main()).slice(0, 100), '|', own.slice(0, 420)); await recorded(`try ${i}`); await shot(`update-try-${i}`)
        await quit(); appDir = OLD; mark = Date.now(); ({ app, page } = await open()); log('BACK ON THE OLD ONE', i, await until(async () => version() === old, 90)); await wait(4000)
      }
      await say('H-1', 'Last words.'); await until(async () => /Last words[^]*Answer \d+\. I see/.test(await words('[data-cy=transcript]')), 60); await wait(1500); const t = await words('[data-cy=transcript]'); log('WHAT THE MODEL KNOWS', t.slice(-900)); log('ON THE SERVER', 'end', sh('turns', hung))
      await quit(); cpSync(join(root, 'data'), join(shots, 'data'), { recursive: true, filter: (p) => !/Cache|GPU|\.sock|Singleton|Crashpad|blob_storage/i.test(p) }); log('THE END'); process.exit(0)
    }
    if (PART === 'signin') {
      const gone = () => { log('SIGNED OUT', sh('signout', hung)); log('ENDED', sh('heal', 'ended', hung)) }
      // The program on the server is ended and its sign-in is gone while BroCrew is closed.
      await say('H-1', 'Kept words 10, a slow 20 one.'); await wait(1500); await again('signed out, closed', gone); await both_('signed out while closed', 100)
      await record(); log('CHECK AGAIN', await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => e.innerText.trim() === 'Check again'); b?.click(); return b ? 'pressed' : 'no such button' })); await both_('signed out after check again', 12)
      await record(); await say('H-1', 'Kept words 11.'); await both_('signed out after sending', 15)
      log('SIGNED IN', sh('signin', hung)); await record(); await say('H-1', 'Kept words 12.'); await both_('signed in after sending', 20)
      // The same while BroCrew is open.
      await say('H-1', 'Kept words 13, a slow 60 one.'); await wait(2000); await record(); gone(); await both_('signed out while open', 100)
      await end()
    }
    if (PART === 'agent') {
      log('AGENT', await page.evaluate((provider) => window.api.runtime.createAgent({ slug: 'fern', displayName: 'Fern', provider }).then((x) => x.slug, (e) => 'refused ' + e), P))
      const sheet = async () => {
        await until(async () => (await page.locator('[data-cy=new-conversation]').count()) > 0, 20)
        await page.evaluate(() => [...document.querySelectorAll('nav button, aside button, button')].find((b) => b.innerText.trim() === 'Team')?.click()); await wait(700)
        log('ROSTER', await press('[data-cy=team-tab-roster]')); await until(async () => (await page.locator('[data-cy=team-open-fern]').count()) > 0, 20); log('CARD', await press('[data-cy=team-open-fern]'))
        await until(async () => (await page.locator('[data-cy=capabilities-start-conversation]').count()) > 0, 20); await wait(300); log('START AS', await press('[data-cy=capabilities-start-conversation]'), ((Date.now() - mark) / 1000).toFixed(1) + 's after opening the app')
      }
      const beside = async (name, box, words_) => {
        const from = Date.now(), before = new Set(await ids()), took = await pick(box); await wait(500)
        if (!(await face()).includes(box)) { log('AS FERN', name, 'WRONG CONNECTION', took, await face(), ((Date.now() - from) / 1000).toFixed(1) + 's'); await shot(`agent-${name}-wrong`); return }
        await page.locator('[data-cy=start-as-agent] [data-cy=prompt-input]').first().fill(words_, { timeout: 5000 }).catch(() => log('AS FERN', name, 'no words taken')); await press('[data-cy=start-as-agent] [data-cy=send-prompt]')
        const row = await until(async () => (conv[name] = (await ids()).find((id) => !before.has(id))) !== undefined, 40), answered = await until(async () => /Answer \d+\./.test(await words('main')), 40)
        log('AS FERN', name, 'on', box, took, '| row', row, '| answer', answered, '| whole', ((Date.now() - from) / 1000).toFixed(1) + 's |', (await main()).slice(0, 200))
      }
      await onThePage(); await again('healthy, another agent'); await sheet(); await both_('agent healthy', 9)
      await onThePage(); await again('hanging, another agent', freeze); await sheet(); await wait(4000); await shot('agent-hanging-5s'); log('AT 5 s', (await words('[data-cy=start-as-agent]').catch(() => 'no sheet')).slice(0, 300)); await recorded('agent hanging')
      await beside('F-1', OK, 'Fern beside: hello.'); await end()
    }
    if (PART === 'checking') {
      // The server hangs: what the conversation says until its check ends, after a press, and when it answers.
      await say('H-1', 'Kept words 10, a slow 20 one.'); await wait(1500); await again('hanging, checking', freeze); await wait(3000); await shot('checking'); await both_('hanging until its check ends', 42)
      await record(); log('CHECK AGAIN', await page.evaluate(() => { const b = [...document.querySelectorAll('main button')].find((e) => e.innerText.trim() === 'Check again'); b?.click(); return b ? 'pressed' : 'no such button' })); await both_('hanging after a press', 40)
      await record(); thaw(); await both_('answers at last', 8); await say('H-1', 'Kept words 11.'); log('ANSWERED', await until(async () => /I see 11 messages/.test(await words('[data-cy=transcript]')), 40)); await end()
    }
    if (PART === 'slow') {
      for (const ms of [0, 100, 500]) {
        await say('H-1', `Kept words 1${ms}, a slow 8 one.`); await wait(1500); await again(`${ms} ms, working`, () => log('SLOW', sh('slow', hung, String(ms)))); await wait(ms === 500 ? 25000 : 16000); await recorded(`${ms} ms, working`)
        await again(`${ms} ms, idle`); await wait(ms === 500 ? 12000 : 7000); await recorded(`${ms} ms, idle`)
        await onThePage(); await again(`${ms} ms, page`); await wait(ms === 500 ? 25000 : 10000); await recorded(`${ms} ms, page`); log('SLOW', sh('slow', hung, '0'))
      }
      await end()
    }
    // 1. Healthy, server used last: the page from its first moment, then a conversation whose answer is under way.
    if (!/conversation|ended/.test(process.env.PART ?? '')) { await onThePage(); await again('healthy, page'); await shot('healthy-page-first'); log('PAGE READY', await until(ready, 100), await face()); await wait(3000); await recorded('healthy page'); await shot('healthy-page') }
    if (!/page|ended/.test(process.env.PART ?? '')) { await say('H-1', 'Kept words 10, a slow 12 one.'); await wait(1500); await again('healthy, busy conversation'); log('CONVERSATION SHOWN', await until(shown, 60)); await shot('healthy-conversation'); await wait(14000); await recorded('healthy conversation'); await shot('healthy-conversation-answered') }
    // 2. The same server hangs before BroCrew is opened: the page alone, until its check ends.
    if (!/conversation|ended/.test(process.env.PART ?? '')) { await onThePage(); await again('hanging, page', freeze); await wait(5000); await shot('hanging-page-5s'); log('AT 5 s', await main())
    if ((await press('[data-cy=model-picker-face]')) === 'ok') { await wait(800); await press(`[data-cy=model-picker-choose-${P}]`); await wait(500); log('PICKER', JSON.stringify(await page.locator('[data-cy=model-picker-connection]').allInnerTexts()).replace(/\\n/g, ' ')); await shot('hanging-picker'); await page.keyboard.press('Escape'); await wait(300) }
    log('CHECK ENDED', await until(async () => (await page.locator('[data-cy=notice-fix]').count()) > 0 || /didn't answer|aborted|couldn't|can't/i.test(await main()), 130), '|', await main()); await wait(500); await recorded('hanging page'); await shot('hanging-reason')
    thaw(); await wait(3000); log('CHECK AGAIN', await press('[data-cy=notice-fix]'), 'ready after', await until(ready, 100), '|', await main()); await shot('healed-page') }
    if (process.env.PART === 'page') { log('THE END'); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); process.exit(0) }
    // 3. An answer is under way when BroCrew closes, and the server hangs before it is opened again.
    await say('H-1', 'Kept words 11, a slow 20 one.'); await wait(1500); await again('hanging, conversation', freeze); const from = Date.now()
    log('CONVERSATION SHOWN', await until(shown, 12), '|', await main()); await wait(500); await recorded('hanging conversation'); await shot('hanging-conversation')
    if (process.env.PART === 'ended') {
      // The hanging program is ended, as when a person restarts the server; the conversation stays on screen.
      await record(); log('ENDED', sh('heal', 'ended', hung)); log('NO LONGER DISCONNECTED', await until(async () => !/Disconnected\.|Checking…/.test(await words('main')), 100), '|', await main()); await wait(1500); await recorded('server started again'); await shot('ended-conversation')
      await say('H-1', 'Kept words 12.'); log('ANSWERED', await until(async () => /Answer \d+\. I see \d+ messages[^]*Kept words 12/.test(await words('[data-cy=transcript]')), 60), '|', await main()); await wait(1000); await shot('ended-answer'); log('THE END')
      await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); process.exit(0)
    }
    await begin('OK-2', OK, 'Healthy beside: hello.'); await begin('L-2', LOCAL, 'Local beside: hello.')
    log('PRESSED', await go('H-1')); log('OPENED BY PRESS', await until(shown, 20), ((Date.now() - from) / 1000).toFixed(0) + 's after opening the app', '|', await main())
    // Reading further up while the server comes back.
    await page.mouse.move(600, 450); await page.mouse.wheel(0, -900); await wait(600); await record(); await wait(300); await shot('hanging-conversation-scrolled')
    thaw(); log('FILLED IN', await until(async () => (await shown()) && !/Disconnected\.|Checking…/.test(await words('main')) && /I see 11 messages/.test(await words('[data-cy=transcript]')), 90), '|', await main()); await wait(2000); await recorded('conversation filling in'); await shot('healed-conversation')
    await say('H-1', 'Kept words 12.'); log('ANSWERED', await until(async () => /I see 12 messages/.test(await words('[data-cy=transcript]')), 40), '|', await main()); await rail(); await shot('healed-answer')
    log('LOOK', sh('look', hung)); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); process.exit(0)
  }
  if (KIND === 'local-short') {
    // Strict: a start counts only once the page itself names the wanted connection.
    const made = await page.evaluate(async (key) => { const add = window.api.runtime.addProviderConnection; const one = await add({ provider: 'claude', name: 'This computer', key }).catch(() => null) ?? await add({ provider: 'claude', kindId: 'claude-api-key', name: 'This computer', fields: { key } }).catch((e) => 'refused ' + e); return JSON.stringify(one).slice(0, 160) }, 'sk-ant-fictional-walk-not-a-real-key'); log('local connection', made); await wait(4000)
    const face = async () => (await words('[data-cy=model-picker-face]').catch(() => 'no face'))
    const choose = async (tile, box, model) => {
      for (let go = 0; go < 4; go++) {
        await press('[data-cy=new-conversation]'); await wait(700)
        if ((await face()).includes(box)) return true
        await press('[data-cy=model-picker-face]'); await wait(900); await press(`[data-cy=model-picker-choose-${tile}]`); await wait(900)
        const there = await until(async () => (await page.evaluate((box) => { const l = [...document.querySelectorAll('[data-cy=model-picker-connection]')].find((e) => e.textContent.includes(box)); if (!l) return false; (l.querySelector('input') ?? l).click(); return true }, box)), 20)
        await wait(2500); const row = await page.evaluate((m) => { const all = [...document.querySelectorAll('[data-cy=model-picker-row]')]; const r = all.find((x) => new RegExp(m, 'i').test(x.dataset.model)); if (!r) return 'no row'; (r.querySelector('input') ?? r).click(); return r.dataset.model }, model)
        await wait(500); await press('[data-cy=model-picker-take]'); await wait(1200); log('PICK', box, there, row, '→', await face())
      }
      return (await face()).includes(box)
    }
    const begin = async (name, tile, box, model, text) => {
      const before = new Set(await ids()), from = Date.now(), took = await choose(tile, box, model)
      const box_ = page.locator('[data-cy=prompt-input]').first()
      if (!took || await box_.fill(text, { timeout: 4000 }).then(() => false, () => true)) { log('BEGIN', name, 'NOT POSSIBLE', '|', await main()); await shot(`${name}-not-possible`); return false }
      await press('[data-cy=choose-ask]'); await wait(300); if (await page.locator('[data-cy=server-folder]').count()) await page.locator('[data-cy=server-folder]').first().fill('/home/walk/w')
      const free = await until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled()), 40); const sent = await press('[data-cy=send-prompt]'); await wait(4000)
      const fresh = (await ids()).filter((id) => !before.has(id)); conv[name] = fresh[0]
      log('BEGIN', name, 'on', box, 'send free after', free, sent, fresh[0] ? 'STARTED' : 'NO ROW', '|', await main()); return fresh.length > 0
    }
    const talks = async (n, text) => { const before = (await go(n), await main()); await say(n, text); log('TALKS', n, await until(async () => { await go(n); const t = await main(); return t !== before && t.split(text).length > 2 }, 30)) }
    const quitAndOpen = async (what) => {
      const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's'); mark = Date.now(); ({ app, page } = await open()); const from = Date.now()
      log('OPENED AGAIN', what, '|', await main())
      const free = await until(async () => { await press('[data-cy=new-conversation]'); const box = page.locator('[data-cy=prompt-input]'); return (await box.count()) > 0 && (await box.first().isEditable()) }, 240)
      log('START PAGE TAKES WORDS AFTER', free, '|', await main()); await shot(`page-${what.replaceAll(' ', '-')}`)
    }
    await begin('L-open', 'claude', 'This computer', 'haiku', 'Local open one: hello.')
    await begin('C-idle', 'claude', 'Claude box', 'haiku', 'Hanging idle one: hello.'); await wait(3000)
    await begin('C-warm', 'claude', 'Claude box', 'haiku', 'Second on the server: hello.'); await wait(3000)
    mark = Date.now(); log('HIT', sh('hit', CASE, 'claude-box'), 'frozen'); await talks('L-open', 'Local while it hangs.')
    log('A START ON THE HANGING SERVER'); await begin('C-new', 'claude', 'Claude box', 'haiku', 'New hanging one: hello.'); await shot('hanging-start')
    await talks('L-open', 'Local during the hanging start.')
    log('A LOCAL START BESIDE IT'); await begin('L-beside', 'claude', 'This computer', 'haiku', 'New local beside: hello.')
    await press('[data-cy=new-conversation]'); await wait(700); log('CANCEL', await cancel()); log('PAGE FREE AFTER CANCEL', await until(async () => !/Starting…/.test(await main()), 30), '|', await main())
    log('A LOCAL START AFTER CANCEL'); await begin('L-after-cancel', 'claude', 'This computer', 'haiku', 'New local after cancel: hello.')
    await quitAndOpen('while hanging')
    log('A LOCAL START AFTER OPENING AGAIN'); await begin('L-again', 'claude', 'This computer', 'haiku', 'New local again: hello.'); await talks('L-open', 'Local after opening again.')
    log('HEAL', sh('heal', CASE, 'claude-box')); await wait(8000)
    mark = Date.now(); log('OFF', sh('off', 'claude-box')); log('A START ON THE SERVER THAT IS OFF'); await begin('C-off', 'claude', 'Claude box', 'haiku', 'New one, server off: hello.')
    log('THE PAGE IS FREE AFTER', await until(async () => { await press('[data-cy=new-conversation]'); return !/Starting…/.test(await main()) }, 120), '|', await main()); await begin('L-off', 'claude', 'This computer', 'haiku', 'New local, server off: hello.')
    await quitAndOpen('server off'); await begin('L-off-again', 'claude', 'This computer', 'haiku', 'New local, server off, again: hello.')
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); process.exit(0)
  }
  if (KIND === 'local') {
    // One hanging server beside a connection on this computer and a healthy server.
    const made = await page.evaluate((c) => window.api.runtime.addProviderConnection(c).then((x) => x.id ?? JSON.stringify(x), (e) => 'refused ' + e), { provider: 'claude', name: 'This computer', key: 'sk-ant-fictional-walk-not-a-real-key' }); log('local connection', made); await wait(3000)
    const page_ = async (what, seconds) => { await press('[data-cy=new-conversation]'); await wait(500); log('PAGE', what, 'takes words after', await until(async () => { await press('[data-cy=new-conversation]'); return (await page.locator('[data-cy=prompt-input]').count()) > 0 && (await page.locator('[data-cy=prompt-input]').first().isEditable()) }, seconds), '|', await main()) }
    const opens = async (n) => { const from = Date.now(); const took = await until(async () => { await go(n); return (await words('[data-cy=session-header]')).includes(first[n]) }, 60); log('OPENS', n, took, '|', await main()) }
    const first = { 'L-open': 'Local open one', 'H-open': 'Healthy one', 'C-idle': 'Hanging idle one' }
    const answered = async (n, text) => log('ANSWERED', n, await until(async () => { await go(n); return (await main()).split(text).length > 2 }, 40))
    await start('L-open', 'claude', 'This computer', 'haiku', 'Local open one: hello.')
    await start('H-open', 'codex', 'Helper box', 'luna', 'Healthy one: hello.')
    await start('C-idle', 'claude', 'Claude box', 'haiku', 'Hanging idle one: hello.')
    await start('C-busy', 'claude', 'Claude box', 'haiku', 'Hanging busy one: a slow 900 one.')
    await wait(9000); for (const n of ['L-open', 'H-open', 'C-idle', 'C-busy']) await see(n, 'before')
    mark = Date.now(); log('HIT', sh('hit', CASE, 'claude-box'))
    await say('C-idle', 'Second words.')
    await say('L-open', 'Local two.'); await answered('L-open', 'Local two.')
    await say('H-open', 'Healthy two.'); await answered('H-open', 'Healthy two.')
    await start('L-new-1', 'claude', 'This computer', 'haiku', 'New local one: hello.'); await wait(8000); await see('L-new-1', 'hanging', true)
    starting = 'C-new'; await start('C-new', 'claude', 'Claude box', 'haiku', 'New hanging one: hello.')
    await wait(20000); await see('C-new', 'hanging-start', true); log('OTHER WORK', 'during the hanging start'); await say('L-open', 'Local during a hanging start.'); await answered('L-open', 'Local during a hanging start.')
    starting = 'L-early'; await start('L-early', 'claude', 'This computer', 'haiku', 'New local early: hello.'); await see('L-early', 'during-a-hanging-start', true)
    await press('[data-cy=new-conversation]'); await wait(700); log('CANCEL', await cancel()); await wait(6000); log('AFTER CANCEL', await main()); await shot('after-cancel')
    starting = 'L-new-2'; await start('L-new-2', 'claude', 'This computer', 'haiku', 'New local two: hello.'); await see('L-new-2', 'after-a-hanging-start', true)
    await say('L-open', 'Local three.'); await answered('L-open', 'Local three.')
    const again = async (what) => {
      const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's')
      mark = Date.now(); ({ app, page } = await open()); await wait(4000); log('OPENED AGAIN', what); await rail()
      await opens('L-open'); await say('L-open', `Local ${what}.`); await answered('L-open', `Local ${what}.`)
      await opens('H-open'); await say('H-open', `Healthy ${what}.`); await answered('H-open', `Healthy ${what}.`)
      await page_(what, 330); await shot(`page-${what}`)
      starting = `L-new-${what}`; await start(`L-new-${what}`, 'claude', 'This computer', 'haiku', `New local ${what}: hello.`); await wait(9000); await see(`L-new-${what}`, 'opened', true)
      starting = `H-new-${what}`; await start(`H-new-${what}`, 'codex', 'Helper box', 'luna', `New healthy ${what}: hello.`); await wait(9000); await see(`H-new-${what}`, 'opened', true)
      await opens('C-idle'); await shot(`C-idle-${what}`)
    }
    await again('while hanging')
    mark = Date.now(); log('HEAL', sh('heal', CASE, 'claude-box')); await wait(20000); await see('C-idle', 'healed'); await page_('healed', 60)
    // Now the server is switched off: first with BroCrew open, then with BroCrew opened again.
    mark = Date.now(); log('OFF', sh('off', 'claude-box'))
    const off = Date.now(); starting = 'C-off'; await start('C-off', 'claude', 'Claude box', 'haiku', 'New one, server off: hello.'); await press('[data-cy=new-conversation]'); log('SERVER OFF, the start ends after', await until(async () => !/Starting…/.test(await main()), 200), 'since off', ((Date.now() - off) / 1000).toFixed(0) + 's |', await main())
    starting = 'L-off'; await start('L-off', 'claude', 'This computer', 'haiku', 'New local, server off: hello.'); await wait(9000); await see('L-off', 'server-off', true)
    await again('server off')
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
    cpSync(join(root, 'data'), join(here, 'shots/data'), { recursive: true, filter: (p) => !/Cache|GPU|\.sock|Singleton|Crashpad|blob_storage/i.test(p) })
    process.exit(0)
  }
  if (KIND === 'gap-ways' || KIND === 'gap-37') {
    // 'gap-37': the same eight, with a 37 s gap two minutes after their last answer, so nobody's five minutes are near.
    const early = KIND === 'gap-37'
    // One provider's server loses its network for about 25 s while the five idle minutes of eight conversations run out.
    const P = process.env.PROVIDER, claude = P === 'claude', server = claude ? 'claude-box' : 'codex-box', box = claude ? 'Claude box' : 'Codex box', model = claude ? 'haiku' : 'luna'
    const mine = ['t1', 't2', 't3', 't4', 'run', 'asked', 'told', 'given'], helpers = ['asker', 'teller', 'giver']
    for (const n of helpers) await start(n, 'codex', 'Helper box', 'luna', `Helper ${n}: hello.`)
    for (const n of mine) await start(n, P, box, model, `Conversation ${n}: hello.`, n === 'run' ? 'auto' : 'ask')
    await wait(9000)
    const label = async (n) => page.evaluate((id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv[n])
    const to = {}; for (const n of mine) to[n] = await label(n); log('labels', JSON.stringify(to))
    mark = Date.now(); const last = {}
    for (const n of mine) { last[n] = Date.now(); await say(n, 'The last answer before the pause.') }
    await wait(4000); for (const n of mine) await see(n, 'answered')
    const due = async (n) => { const left = last[n] + (early ? 120000 : 295000) - Date.now(); if (left > 0) await wait(left) }
    await at(early ? 118 : 292); log('CUT', server, sh('hit', CASE, server)); const cut = Date.now()
    for (const n of ['t1', 't2', 't3', 't4']) { await due(n); await say(n, `Sent in the gap, a slow 20 one.`) }
    await due('run'); await say('run', claude ? 'RUN date >> /home/walk/w/ran.txt THEN a slow 20 answer.' : 'Sent in the gap, a slow 20 one.')
    await say('asker', `CALL ask_question ${JSON.stringify({ who_answers: 'an-agent', agent: to.asked, question: 'Which colour, please?' })}`)
    await say('teller', `CALL message_agent ${JSON.stringify({ agent: to.told, text: 'A note from another agent.' })}`)
    await say('giver', `CALL give_work ${JSON.stringify({ profile: 'brobot', to: to.given, title: 'A made-up job', brief: 'Count the files.', definition_of_done: 'Counted.' })}`)
    await wait(Math.max(0, early ? cut + 37000 - Date.now() : last.given + 304500 - Date.now())); log('BACK after', ((Date.now() - cut) / 1000).toFixed(0) + 's', sh('heal', CASE, server)); mark = Date.now()
    const everyone = [...mine, ...helpers]
    for (const s of [20, 90, 420]) { await at(s); await rail(); for (const n of everyone) await see(n, `back-${s}`, s === 90) }
    log('RAN', sh('ran', server))
    for (const n of mine) await say(n, 'Please carry on.')
    await wait(25000); for (const n of everyone) await see(n, 'the-end', true)
    if (early) {
      // The server never comes back: whatever was on its way must not keep a conversation awake for good.
      mark = Date.now(); log('GONE FOR GOOD', sh('hit', CASE, server))
      for (const n of ['t1', 't2', 't3', 't4']) await say(n, 'Into nothing.')
      for (const s of [90, 440]) { await at(s); await rail(); for (const n of mine) await see(n, `gone-${s}`) }
      sh('heal', CASE, server); await wait(3000)
    }
    log('RAN', sh('ran', server)); log('LOOK', server, sh('look', server)); log('LOOK', 'helper', sh('look', 'helper-box'))
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
    cpSync(join(root, 'data'), join(here, 'shots/data'), { recursive: true, filter: (p) => !/Cache|GPU|\.sock|Singleton|Crashpad|blob_storage/i.test(p) })
    process.exit(0)
  }
  await start('C-idle', 'claude', 'Claude box', 'haiku', 'Idle one: hello.')
  await start('X-idle', 'codex', 'Codex box', 'luna', 'Idle one: hello.')
  await start('C-given', 'claude', 'Claude box', 'haiku', 'Given one: hello.')
  await start('X-given', 'codex', 'Codex box', 'luna', 'Given one: hello.')
  await start('H-claude', 'codex', 'Helper box', 'luna', 'Helper for Claude: hello.')
  await start('H-codex', 'codex', 'Helper box', 'luna', 'Helper for Codex: hello.')
  await start('C-busy', 'claude', 'Claude box', 'haiku', 'Busy one: a slow 260 one.')
  await start('X-busy', 'codex', 'Codex box', 'luna', 'Busy one: a slow 260 one.')
  await wait(14000)
  for (const n of Object.keys(conv)) { await go(n); await wait(600); log('before', n, (await main()).slice(-330)) }
  const label = async (n) => page.evaluate(async (id) => { const s = document.querySelector(`[data-cy="open-session-${id}"]`); return (s?.closest('li') ?? s)?.innerText.match(/W\d+(\.\d+)*/)?.[0] ?? null }, conv[n])
  await rail()
  const given = { C: await label('C-given'), X: await label('X-given') }; log('labels', JSON.stringify(given))
  if (KIND === 'gap') {
    // An ordinary network gap of 25 s that happens to span the five idle minutes of two conversations.
    const idle = ['C-idle', 'X-idle'], control = ['C-given', 'X-given'], four = [...idle, ...control]
    mark = Date.now(); for (const n of idle) await say(n, 'The last answer before the pause.')
    await wait(3000); for (const n of idle) await see(n, 'answered')
    await at(150); for (const n of control) await say(n, 'Answered later, so not due yet.')
    await at(284); for (const b of both) log('CUT', b, sh('hit', CASE, b))
    for (const n of four) await say(n, 'Sent in the gap.')
    await at(309); for (const n of four) await see(n, 'in-the-gap')
    for (const b of both) log('BACK', b, sh('heal', CASE, b)); mark = Date.now()
    for (const s of [15, 60, 150]) { await at(s); await rail(); for (const n of four) await see(n, `back-${s}`, s === 150) }
    for (const n of four) await say(n, `Last words to ${n}.`)
    await wait(20000); for (const n of four) await see(n, 'the-end')
    for (const b of both) log('LOOK', b, sh('look', b))
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
    cpSync(join(root, 'data'), join(here, 'shots/data'), { recursive: true, filter: (p) => !/Cache|GPU|\.sock|Singleton|Crashpad|blob_storage/i.test(p) })
    process.exit(0)
  }
  if (KIND === 'restart') {
    const four = ['C-idle', 'X-idle', 'C-busy', 'X-busy']
    // First a short freeze, well inside the five idle minutes.
    mark = Date.now(); for (const b of both) log('HIT', b, sh('hit', CASE, b))
    await say('C-idle', 'Short freeze.'); await say('X-idle', 'Short freeze.'); await at(40)
    for (const n of four) await see(n, 'short-frozen')
    mark = Date.now(); for (const b of both) log('HEAL', b, sh('heal', CASE, b)); await at(12); for (const n of four) await see(n, 'short-healed')
    // Then BroCrew itself is quit and opened again while the servers are frozen.
    mark = Date.now(); for (const b of both) log('HIT', b, sh('hit', CASE, b))
    await say('C-idle', 'Sent before the quit.'); await say('X-idle', 'Sent before the quit.')
    await start('C-new', 'claude', 'Claude box', 'haiku', 'New one: hello.'); await at(30); log('CANCEL', await cancel()); await wait(9000); log('AFTER CANCEL', await main()); await shot('cancelled')
    starting = 'H-new'; await start('H-new', 'codex', 'Helper box', 'luna', 'New one elsewhere: hello.'); await wait(4000); await see('H-new', 'other-server', true)
    let q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's')
    ;({ app, page } = await open()); await wait(5000); log('OPENED AGAIN'); await rail()
    for (const n of four) await see(n, 'opened-frozen', true)
    starting = 'H-new'; await start('H-new', 'codex', 'Helper box', 'luna', 'New one elsewhere: hello.'); await wait(5000); await see('H-new', 'opened-other-server', true)
    await wait(35000); for (const n of four) await see(n, 'opened-frozen-later')
    for (const n of ['C-idle', 'X-idle']) { await go(n); log('IN THE BOX', n, JSON.stringify(await page.locator('[data-cy=prompt-input]').first().inputValue().catch(async () => words('[data-cy=prompt-input]').catch(() => 'no box')))) ; await say(n, 'Sent after the quit.') }
    await wait(30000); for (const n of four) await see(n, 'sent-again-frozen')
    mark = Date.now(); for (const b of both) log('HEAL', b, sh('heal', CASE, b))
    for (const s of [10, 50, 100]) { await at(s); for (const n of [...four, 'H-new']) await see(n, `healed-${s}`, s === 100) }
    for (const n of four) await say(n, `Last words to ${n}.`)
    await wait(20000); for (const n of four) await see(n, 'the-end', true)
    for (const b of both) log('LOOK', b, sh('look', b))
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))])
    cpSync(join(root, 'data'), join(here, 'shots/data'), { recursive: true, filter: (p) => !/Cache|GPU|\.sock|Singleton|Crashpad|blob_storage/i.test(p) })
    process.exit(0)
  }
  mark = Date.now()
  for (const b of both) log('HIT', KIND, b, sh('hit', CASE, b))
  mark = Date.now()
  await say('C-idle', 'Second words.'); await say('X-idle', 'Second words.')
  for (const [h, g] of [['H-claude', given.C ?? 'W3'], ['H-codex', given.X ?? 'W4']]) await say(h, `CALL give_work ${JSON.stringify({ profile: 'brobot', to: g, title: 'A made-up job', brief: 'Work from the helper: count the files.', definition_of_done: 'Counted.' })}`)
  await start('C-new', 'claude', 'Claude box', 'haiku', 'New one: hello.')
  starting = 'C-new'
  const all = ['C-idle', 'X-idle', 'C-busy', 'X-busy', 'C-new', 'X-new', 'C-given', 'X-given', 'H-claude', 'H-codex']
  for (const s of [35, 75, 130]) { await at(s); await rail(); for (const n of all) await see(n, `at-${s}`, s === 130) }
  // A person tries to get out: Stop on the running turn and on the unanswered message.
  if (!conv['C-new']) { await press('[data-cy=new-conversation]'); await wait(700); log('CANCEL C-new', await cancel()); await wait(1500); log('AFTER CANCEL', await main()); await shot('C-new-cancelled') }
  starting = 'X-new'; await start('X-new', 'codex', 'Codex box', 'luna', 'New one from Codex: hello.')
  await at(170)
  for (const n of ['C-busy', 'X-busy', 'C-idle', 'X-idle']) { await stop(n); await wait(2600); log('AFTER STOP', n, await main(), '| buttons', await buttons()) }
  for (const n of ['C-busy', 'X-busy']) { await say(n, 'Words after the stop.'); await wait(500); log('AFTER SAY', n, await main(), '| buttons', await buttons()); await shot(`${n}-after-stop`) }
  for (const n of ['C-idle', 'X-idle']) { await say(n, 'Third words.', 'interrupt-send-prompt'); await wait(3000); log('AFTER STOP AND SEND', n, await main(), '| buttons', await buttons()); await shot(`${n}-stop-and-send`) }
  await at(240); await rail(); for (const n of all) await see(n, 'before-heal')
  await press('[data-cy=rail-settings]'); await wait(600); await press('[data-cy=settings-tab-providers]'); await wait(600); await press('[data-cy=provider-tile-claude]'); await wait(600)
  await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === 'Check again').forEach((b) => b.click()))
  log('PROVIDERS', await until(async () => !(await rows()).some((x) => /Checking/.test(x)), 70), JSON.stringify(await rows())); await shot('providers')
  for (const b of both) if (KIND === 'disk') log('LOOK', b, sh('look', b))
  mark = Date.now(); for (const b of both) log('HEAL', b, sh('heal', CASE, b)); mark = Date.now()
  for (const s of [6, 45, 110]) { await at(s); await rail(); const known = new Set(Object.values(conv)); const late = (await ids()).filter((id) => !known.has(id)); if (late.length) { log('LATE ROWS', late.join(' ')); late.forEach((id, i) => (conv['late-' + i] = id)); for (const n of Object.keys(conv).filter((x) => x.startsWith('late') && !all.includes(x))) all.push(n) } for (const n of all) await see(n, `healed-${s}`, s === 110) }
  for (const n of ['C-idle', 'X-idle', 'C-busy', 'X-busy', 'C-new', 'X-new', 'C-given', 'X-given']) if (conv[n]) await say(n, `Last words to ${n}.`)
  await wait(25000); for (const n of all) await see(n, 'the-end', true)
  for (const b of [...both, 'helper-box']) log('LOOK', b, sh('look', b))
  // Quitting while it is hit, with a turn running.
  await say('C-idle', 'A slow 200 turn for the quit.'); await say('X-idle', 'A slow 200 turn for the quit.'); await wait(4000)
  for (const b of both) log('HIT', KIND, b, sh('hit', CASE, b))
  await wait(3000); const q = Date.now(); await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]); log('QUIT took', ((Date.now() - q) / 1000).toFixed(1) + 's')
  for (const b of both) sh('heal', CASE, b)
} catch (error) { log('FAILED', String(error?.stack ?? error).slice(0, 900)); log('PAGE', (await words().catch(() => '')).slice(0, 2500)); await shot('failed'); await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 30000))]) }
cpSync(join(root, 'data'), join(here, 'shots/data'), { recursive: true, filter: (p) => !/Cache|GPU|\.sock|Singleton|Crashpad|blob_storage/i.test(p) })
process.exit(0)
