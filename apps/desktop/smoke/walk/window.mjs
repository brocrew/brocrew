// The window itself: three widths, the panel and its divider, the menu, the Graph's cards and the keyboard.
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { heard, home, startStandin } from './app.mjs'
import { execFileSync } from 'node:child_process'
import { begin, call, cut, cy, focus, go, now, picture, press, say, size, start, texts, tidy, titleBar, until, viewer, wait, win, wrongWords } from './talk.mjs'
const standin = startStandin(); await wait(1000); let failed = false, wrong = 0
const MOD = win ? 'Control' : 'Meta', key = async (k) => { await now.page.keyboard.press(k); await wait(700) }, step = async (what, run) => { try { await run() } catch (e) { failed = true; say(`FAILED ${what}`, String(e?.stack ?? e).slice(0, 500)); await picture(now, `failed ${what}`).catch(() => {}) } }
const divider = () => now.page.evaluate(() => { const d = document.querySelector('[data-cy="drawer-divider"]'); return d ? { min: d.ariaValueMin, max: d.ariaValueMax, now: d.ariaValueNow, box: (({ x, y, width, height }) => ({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }))(d.getBoundingClientRect()) } : 'no divider' })
try {
  mkdirSync(join(home, 'Bäckerei Übersicht'), { recursive: true }); const shop = realpathSync.native(join(home, 'Bäckerei Übersicht')), put = (name, text) => { writeFileSync(join(shop, name), text); return join(shop, name) }
  await begin(); say('SIZE', await size(1320, 900))
  const one = await start('Plan the opening of the new bakery with prices, hours and a menu for the weekend market'), two = await start('hello from the second one')
  await call(one, 'show_to_person', { target: put('Plan.md', '# Plan\n\n- [ ] Flour\n- [x] Oven\n\n**Bold words** and a table:\n\n| Bread | Price |\n|---|---|\n| Rye | 3 |\n'), title: 'The plan for the opening', about: 'what is done and what is next' })
  await call(one, 'update_work', { resources: [put('Preise.md', '# Preise\n'), put('Zeiten.md', '# Zeiten\n')], status: 'Prices and hours are written.' })
  for (const title of ['Write the menu for the weekend market with every bread, its price and what is in it', 'Ask the oven maker for a second offer', 'Draw a sign']) await call(one, 'give_work', { to: 'new', conversation_title: title, connectionId: now.connection, model: now.model, profile: 'brobot', title, brief: 'Please do it.', definition_of_done: 'It is there.', resources: [join(shop, 'Preise.md')] })
  await wait(4000); await go(one)
  await step('sizes', async () => {
    for (const w of Number(process.env.WALK_SCALE) > 1 ? [1280, 860] : [1600, 1320, 860]) {
      say(`WIDTH ${w}`, await size(w, 860)); await go(one); say(`TITLE BAR at ${w}`, await titleBar())
      for (const tab of ['conversation', 'graph', 'files', 'waiting']) { say(`TAB ${tab} at ${w}`, await press(`[data-cy="main-tab-${tab}"]`)); await wait(tab === 'graph' ? 2200 : 900); await picture(now, `${w} ${tab}`); await cut(`${w} ${tab}`); wrong += await wrongWords(`${w} ${tab}`) }
      await press('[data-cy="main-tab-conversation"]'); if (!(await cy('session-drawer').first().isVisible().catch(() => false))) say(`PANEL OPENS at ${w}`, { did: await press('[data-cy="toggle-session-panel"]'), there: (await wait(800), await cy('session-drawer').first().isVisible().catch(() => false)) })
      for (const tab of ['open', 'work', 'changes', 'info']) { const did = await press(`[data-cy="drawer-tab-${tab}"]`); await wait(700); say(`PANEL TAB ${tab} at ${w}`, { did, says: (await texts('[data-cy="session-drawer"]')).join(' ').slice(0, 240) }); await picture(now, `${w} panel ${tab}`); await cut(`${w} panel ${tab}`); wrong += await wrongWords(`${w} panel ${tab}`) }
      if (w === 860) { await press('[data-cy="toggle-session-panel"]'); await wait(600); await picture(now, '860 panel closed'); await cut('860 panel closed') }
    }
  })
  await step('panel', async () => {
    say('PANEL SIZE', await size(Number(process.env.WALK_SCALE) > 1 ? 1280 : 1600, 860)); await go(one); if (!(await cy('session-drawer').first().isVisible().catch(() => false))) await press('[data-cy="toggle-session-panel"]'); await wait(700)
    say('CLOSED', { did: await press('[data-cy="toggle-session-panel"]'), there: (await wait(600), await cy('session-drawer').first().isVisible().catch(() => false)) }); say('OPEN AGAIN', { did: await press('[data-cy="toggle-session-panel"]'), there: (await wait(600), await cy('session-drawer').first().isVisible().catch(() => false)) })
    const d = await divider(); say('DIVIDER', d); if (d.box) { const x = d.box.x + d.box.width / 2, y = d.box.y + d.box.height / 2; await now.page.mouse.move(x, y); await now.page.mouse.down(); await now.page.mouse.move(x - 60, y, { steps: 4 }); await now.page.mouse.move(x - 120, y, { steps: 4 }); await now.page.mouse.up(); await wait(400); say('AFTER THE MOUSE, 120 TO THE LEFT', await divider()) }
    await cy('drawer-divider').first().focus(); for (const [k, n] of [['ArrowLeft', 3], ['ArrowRight', 5], ['End', 1], ['Home', 1], ['ArrowLeft', 4]]) { for (let i = 0; i < n; i++) await now.page.keyboard.press(k); await wait(300); say(`AFTER ${n} x ${k}`, (await divider()).now) } const before = (await divider()).now
    await press('[data-cy="drawer-tab-changes"]'); await wait(500); say('PREVIEW', { did: await press('[data-cy="card-files"] [data-cy="document-row"]'), ...(await wait(1500), await viewer()) }); await picture(now, 'preview at a chosen width'); await cut('preview'); await key('Escape'); say('AFTER ESCAPE', { left: (await viewer()).says.length, focus: await focus(), panel: await cy('session-drawer').first().isVisible() })
    await now.page.reload(); await wait(5000); await go(one); await wait(800); say('WIDTH AFTER OPENING AGAIN', { before, now: (await divider()).now })
  })
  await step('graph', async () => {
    await press('[data-cy="main-tab-graph"]'); await wait(3000); say('CARDS', await texts('[data-cy="conversation-graph"] [data-cy="forest-rows"]')); say('FILE NUMBERS', await now.page.evaluate(() => [...document.querySelectorAll('[data-cy="forest-root-files"], [data-cy="forest-task-files"]')].map((e) => `${e.innerText.trim()} | ${e.title}`))); await picture(now, 'graph wide'); await cut('graph wide')
    say('A NUMBER', { did: await press('[data-cy="forest-root-files"]'), then: (await wait(2000), await texts('[data-cy="files-library"]')).map((t) => t.slice(0, 200)) }); await picture(now, 'attached files'); await cut('attached files'); say('BACK', await press('[data-cy="attachments-back"]'))
  })
  await step('menu', async () => {
    await size(Number(process.env.WALK_SCALE) > 1 ? 1280 : 1320, 860)
    for (const item of ['waiting', 'scheduled', 'away', 'sessions', 'files', 'team', 'plugins', 'settings']) { const did = await press(`[data-cy="rail-${item}"]`); await wait(1500); say(`MENU ${item}`, { did, says: tidy(await now.page.locator('main').first().innerText().catch(() => '')).slice(0, 200) }); await picture(now, `menu ${item}`); await cut(`menu ${item}`); wrong += await wrongWords(`menu ${item}`) }
    for (const tab of ['general', 'providers', 'tools', 'skills', 'themes', 'storage']) { const did = await press(`[data-cy="settings-tab-${tab}"]`); if (did !== 'pressed') { say(`SETTINGS ${tab}`, did); continue } await wait(1200); await cut(`settings ${tab}`); wrong += await wrongWords(`settings ${tab}`); await picture(now, `settings ${tab}`) }
    say('FOLDED', await press('[data-cy="rail-fold"]')); await wait(700); await picture(now, 'menu folded'); say('UNFOLDED', await press('[data-cy="rail-fold"]')); await wait(500)
  })
  await step('keyboard', async () => {
    await go(one); await press('[data-cy="main-tab-conversation"]'); const palette = () => now.page.locator('[data-cy="palette-panel"]').isVisible().catch(() => false)
    say('NAMES OF KEYS', await now.page.evaluate(() => [...new Set([...document.querySelectorAll('body *')].flatMap((e) => [[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(''), e.title, e.ariaLabel].filter((t) => t && /Ctrl|Alt|⌘|⇧|↵|Shift|Enter/.test(t)).map((t) => t.trim().slice(0, 90))))]))
    await key(`${MOD}+k`); say('CTRL K', await palette()); await picture(now, 'palette'); wrong += await wrongWords('palette'); await cut('palette'); await key('Escape'); say('ESCAPE CLOSES IT', !(await palette()))
    await key(`${MOD}+n`); say('CTRL N', await cy('new-conversation-surface').first().isVisible().catch(() => false)); wrong += await wrongWords('new conversation'); await cut('new conversation'); await picture(now, 'new conversation')
    await key(win ? 'Alt+ArrowLeft' : 'Meta+['); say('BACK', { there: await cy('new-conversation-surface').first().isVisible().catch(() => false), conversation: await now.page.locator('[data-session-id]').first().getAttribute('data-session-id').catch(() => null) === one }); await key(win ? 'Alt+ArrowRight' : 'Meta+]'); say('FORWARD', await cy('new-conversation-surface').first().isVisible().catch(() => false)); await key(win ? 'Alt+ArrowLeft' : 'Meta+[')
    await go(one); await cy('prompt-input').first().click(); await now.page.keyboard.type('First line'); await now.page.keyboard.press('Enter'); await now.page.keyboard.type('second line'); say('ENTER MAKES A LINE', await cy('prompt-input').first().inputValue().catch(() => cy('prompt-input').first().innerText())); const n = heard().length; await key(`${MOD}+Enter`); say('CTRL ENTER SENDS', await until('the message', 20_000, () => heard().slice(n).some((h) => h.words?.at(-1)?.includes('second line'))).catch(() => false)); await wait(2500)
    await press('[data-cy="main-tab-files"]'); await wait(600); await now.page.evaluate(() => document.activeElement?.blur()); await key('/'); say('SLASH', await focus()); const tabs = now.page.locator('[data-cy="main-tab-conversation"]'); await tabs.focus(); await key('ArrowRight'); say('ARROW IN THE TABS', { focus: await focus(), chosen: await texts('[data-cy="main-tabs"] [aria-selected="true"]') })
  })
  if (win) await step('the desktop', async () => { for (const w of Number(process.env.WALK_SCALE) > 1 ? [1200, 860] : [1320, 860]) { await size(w, 800); await go(one); await now.app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.setOpacity?.(1); b.show(); b.moveTop() }); await wait(2500); execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $s=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object System.Drawing.Bitmap $s.Width,$s.Height; [System.Drawing.Graphics]::FromImage($b).CopyFromScreen(0,0,0,0,$b.Size); $b.Save('${join(process.env.WALK_OUT, `desktop-${w}.png`)}'); Write-Output "$($s.Width) x $($s.Height)"`], { encoding: 'utf8' }); say(`DESKTOP at ${w}`, 'photographed') } })
  say('WRONG WORDS IN ALL', wrong); say('ERRORS IN THE WINDOW', now.errors)
} catch (error) { failed = true; say('FAILED', String(error?.stack ?? error).slice(0, 900)); if (now.page) await picture(now, 'failed').catch(() => {}) }
say('THE END', failed ? 'not whole' : 'whole'); await now.app?.close().catch(() => {}); standin.kill(); process.exit(failed ? 1 : 0)
