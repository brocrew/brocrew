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
const sh = (...args) => { try { return execFileSync(join(here, 'measure/servers.sh'), args, { encoding: 'utf8', timeout: 90000 }).trim() } catch (e) { return 'FAILED ' + String(e.stdout ?? '') + String(e.stderr ?? e).slice(0, 300) } }
let appDir = join(here, process.env.PART === 'older' || (process.env.PART === 'rules' && process.env.QUEUE === '1') || (process.env.PART === 'asks' && process.env.QUEUE === '3') ? 'other/apps/desktop' : 'apps/desktop')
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
    const UPDATE = /again|update|dropped|given|network|stuck|frozen|idle|many|early|together|busy|older|folder|rules|address|reason|recorded|asks|refused|gone|gone2|lost|kept|question|behind|drawings|seen|waits|calls|stops/.test(process.env.PART ?? '')
    if (/^(together|reason)$/.test(process.env.PART ?? '')) await begin('L-1', LOCAL, 'Local one: hello.')
    if (/^(given|recorded)$/.test(process.env.PART ?? '')) await begin('G-1', process.env.PART === 'recorded' && process.env.QUEUE === '2' ? H : 'Helper box', 'The giver: hello.')
    if (process.env.PART === 'dropped') await begin('L-1', LOCAL, 'Local one: hello.')
    if (!UPDATE) { await begin('OK-1', OK, 'Healthy one: hello.'); await begin('L-1', LOCAL, 'Local one: hello.') }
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

    // The sign-in on a server lost, refused or read from the wrong place: what stands there, and what becomes of a message that waits.
    const seen = async (what, name) => {
      await go(name); await wait(500)
      const state = await page.evaluate(() => {
        const vis = (e) => e.getClientRects().length > 0, txt = (e) => e.innerText.replace(/\s+/g, ' ').trim().slice(0, 260)
        const boxes = [...document.querySelectorAll('[data-cy=pane-server-sign-in], [data-cy=pane-sign-in], [data-cy=sign-in-superseded], [data-cy=credential-notice]')].filter(vis).map((e) => `${e.dataset.cy}: ${txt(e)}`)
        const all = (document.querySelector('[data-cy=transcript]')?.innerText ?? '').replace(/\s+/g, ' ')
        return { boxes, notice: [...document.querySelectorAll('[data-cy=composer-notice], [data-cy=session-error], .turn-error')].filter(vis).map(txt), typed: document.querySelector('[data-cy=prompt-input]')?.value ?? '', waiting: (all.match(/not sent ·[^.]*/g) ?? []).map((x) => x.slice(0, 80)), startNew: /Start a new conversation/.test(all), tail: all.slice(-420) }
      })
      log('SEEN', what, '|', JSON.stringify(state)); await shot(what.replace(/[^a-z0-9]+/gi, '-'))
    }
    const over = async (what, times, name) => { const from = Date.now(); for (const t of times) { await wait(Math.max(0, from + t * 1000 - Date.now())); await seen(`${what} ${t}s`, name) } }
    const arrived = (text) => log('ARRIVED', text, sh('turns', hung).split('\n').filter((l) => l.includes(`"${text}"`)).length > 0 ? 'yes' : 'NO', '| times as the newest:', sh('turns', hung).split('\n').filter((l) => l.trimEnd().endsWith(`"${text}"]`)).length)
    const tile = P
    const providers = async (what) => { await press('[data-cy=rail-settings]'); await wait(700); await press('[data-cy=settings-tab-providers]'); await wait(700); await press(`[data-cy=provider-tile-${tile}]`); await wait(700); await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.innerText.trim() === 'Check again').forEach((b) => b.click())); await wait(9000); log('PROVIDERS', what, JSON.stringify((await rows()).filter((x) => x.includes(H)))); await shot(`providers-${what.replace(/[^a-z0-9]+/gi, '-')}`) }
    const kinds = (process.env.CASES ?? '').split(',')
    const quit = async () => { await Promise.race([app.close(), new Promise((r) => setTimeout(r, 60000))]) }, reopen = async () => { ({ app, page } = await open()); await wait(4000) }
    const head = async () => (await words('main')).slice(0, 230), beats = (when) => log('ON THE SERVER', when, sh('beats', hung))
    const look = async (when, n) => { const r = await go(n); await wait(900); log(when, n, r, 'head', (await head()).slice(0, 150), '| buttons', await buttons(), '| red', JSON.stringify(await page.locator('[data-cy=session-error], [data-cy=archive-refused], .liveness-detail').allInnerTexts()), '| end', (await words('[data-cy=transcript]').catch(() => 'no page')).slice(-200)); await shot(`${when.replace(/ /g, '-')}-${n}`) }
    const more = async (what) => { await press('[data-cy=conversation-more]'); await wait(600); return press(`[data-cy=${what}]`) }
    // Stop while an agent compacts its conversation: with its server there, lost while open, and away as BroCrew is opened again.
    const held = () => sh('held', hung), of_ = (n) => held().split('|').filter((x) => x.includes(` ${n} `)).join(' ; ')
    // The Compact button as a person presses it, and its question.
    const compact = async () => { const find = () => page.evaluate(() => { const all = [...document.querySelectorAll('.compact-press')].filter((e) => e.offsetParent && !e.disabled); all[0]?.click(); return all.length ? all[0].dataset.cy : 'none' }); let at = await find(); if (at === 'none') { log('PANEL', await press('[data-cy=toggle-session-panel]')); await wait(1200); at = await find() } if (at === 'none') { log('TAB', await press('[data-cy=drawer-tab-context]')); await wait(900); at = await find() } await wait(700); await shot('the-question'); return `${at}, then ${await press('.door-compact')}` }
    for (const n of ['K-0', 'K-1', 'K-2', 'K-3']) {
      await begin(n, H, `${n}: hello.`, 'choose-auto'); for (const k of [1, 2]) { await say(n, `${n}: more words, part ${k}.`); await wait(2500) }
      log('HOLD', sh('hold', hung, n)); await go(n); log('ASKED', await compact()); log('COMPACTS', n, await until(async () => /HELD/.test(of_(n)), 40), of_(n)); await wait(1500); await look('compacting', n)
      if (n === 'K-0') { await stop(n); for (const t of [2, 8]) { await wait(t * 1000); log('AFTER THE STOP', n, of_(n)) }; await look('stopped', n); log('HOLD', sh('hold', hung, 'off')); await wait(3000); continue }
      if (n === 'K-2') { await quit(); log('NETWORK GOES', sh('hit', 'network', hung)); await reopen(); await go(n); await wait(2000) } else log('NETWORK GOES', sh('hit', 'network', hung))
      log('NOTICED', await until(async () => /Disconnected\./.test(await head()), 150)); await look('away', n); await stop(n); await wait(2500); await look('stop pressed', n); log('STILL HELD', n, of_(n))
      // K-3: the compaction is over there before the server is back; the stop must not reach what comes next.
      if (n === 'K-3') { log('HOLD', sh('hold', hung, 'off')); await wait(15000); log('OVER THERE', n, of_(n)) }
      log('NETWORK BACK', sh('heal', 'network', hung)); const from = Date.now(); log('MET AGAIN', await until(async () => !/Disconnected\.|Checking…/.test(await head()), 120))
      for (const t of [10, 40, 75]) { await wait(Math.max(0, from + t * 1000 - Date.now())); log('ON THE SERVER', n, `${t}s after`, of_(n)) }
      await look('at the end', n); log('HOLD', sh('hold', hung, 'off')); await wait(6000); await say(n, `${n}: still there?`); await wait(9000); await look('written', n)
    }
    log('TURNS', sh('turns', hung).slice(-2500)); await end()
  }
} catch (e) { log('FAILED', String(e?.stack ?? e).slice(0, 900)); await shot('failed') }
process.exit(0)
