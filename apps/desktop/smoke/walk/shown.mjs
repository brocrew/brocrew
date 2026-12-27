// What agents on this Mac show the person, with Claude or Codex: shown, shown again, opened, deleted, and after opening again.
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { heard, home, open, picture, say, startStandin, until, wait } from './app.mjs'
const provider = process.argv[2], standin = startStandin()
await wait(1000)
let now, failed = false
const cy = (name) => now.page.locator(`[data-cy="${name}"]`)
const idle = () => until('the turn to end', 120_000, async () => (await cy('session-status').first().getAttribute('data-status').catch(() => null)) === 'idle')
const tidy = (t) => t.replace(/\s+/g, ' ').trim(), texts = async (sel) => (await now.page.locator(sel).allInnerTexts().catch(() => [])).map(tidy)
async function start(text) {
  await cy('new-conversation').first().click()
  const surface = cy('new-conversation-surface'); await surface.waitFor({ state: 'visible' }); await surface.locator('[data-cy="model-picker-face"]').click()
  const panel = cy('model-picker-panel'); await panel.waitFor({ state: 'visible' })
  const choice = panel.locator(`[data-cy="model-picker-choose-${provider}"]`); if (await choice.count()) await choice.check()
  await panel.locator('[data-cy="model-picker-connection"]', { hasText: 'Walk key' }).locator('input').check()
  const list = panel.locator('[data-cy="model-picker-row"]'); await list.first().waitFor({ state: 'visible', timeout: 120_000 })
  const models = await list.evaluateAll((all) => all.map((row) => row.dataset.model)), model = models.find((m) => /haiku|luna/i.test(m)) ?? models[0]
  await panel.locator(`[data-cy="model-picker-row"][data-model="${model}"] input`).first().check(); await panel.locator('[data-cy="model-picker-take"]').click()
  await surface.locator('[data-cy="choose-ask"]').click(); await surface.locator('[data-cy="prompt-input"]').fill(text); await surface.locator('[data-cy="send-prompt"]').click()
  await until(`an answer to ${text}`, 150_000, () => heard().find((h) => h.kind === provider && h.words.at(-1) === text)); await idle()
  return now.page.locator('[data-session-id]:has([data-cy="transcript"])').first().getAttribute('data-session-id')
}
const go = async (id) => { await now.page.locator(`[data-cy="open-session-${id}"]`).first().click(); await wait(1200) }
async function call(id, tool, args) {
  await go(id); const before = heard().length; await cy('prompt-input').first().fill(`CALL ${tool} ${JSON.stringify(args)}`); await cy('send-prompt').first().click()
  let asked = false
  const got = await until(`${tool} to answer`, 120_000, async () => { const card = cy('permission-allow'); if (await card.count()) { asked = true; await card.last().click() } return heard().slice(before).find((h) => h.kind === provider && /^Tool answer/.test(h.said)) })
  await idle(); await wait(700); say(`${tool} ${JSON.stringify(args).slice(0, 150)}`, { asked, said: got.said.slice(0, 420) })
}
const list = () => now.page.evaluate(() => window.api.runtime.documents())
async function files(when, ...ids) {
  await now.page.evaluate(() => window.dispatchEvent(new Event('focus'))); await wait(700)
  say(`FILES ${when}`, (await list()).map((d) => [d.title, d.about, d.opens, `${d.conversations.length} conversations`]))
  await cy('main-tab-files').first().click(); await wait(1000); say(`FILES TAB ${when}`, await texts('[data-cy="conversation-files"]')); await picture(now, `files ${when}`); await cy('main-tab-conversation').first().click()
  for (const id of ids) { await go(id); say(`CONVERSATION ${ids.indexOf(id) + 1} ${when}`, { here: await texts('[data-cy="card-files"], [data-cy="session-files"], [data-cy="documents-here"]'), lines: await texts('[data-cy="shown-file"]'), end: (await texts('[data-cy="transcript"]')).join(' ').slice(-260) }); await picture(now, `conversation ${ids.indexOf(id) + 1} ${when}`) }
}
const watch = () => now.app.evaluate(({ shell }) => { globalThis.walkOpened = []; globalThis.walkReal ??= shell.openPath.bind(shell); shell.openPath = async (path) => { globalThis.walkOpened.push(`opened ${path}`); return '' }; shell.showItemInFolder = (path) => { globalThis.walkOpened.push(`in its folder ${path}`) } })
async function press(title) {
  await cy('main-tab-files').first().click(); await wait(700)
  const did = await now.page.evaluate((title) => { const e = [...document.querySelectorAll('[data-cy="conversation-files"] button')].find((b) => b.innerText.includes(title) && b.offsetParent); if (!e) return 'no such row'; e.click(); return 'pressed' }, title); await wait(2000)
  say(`PRESS ${title}`, { did, system: await now.app.evaluate(() => globalThis.walkOpened.splice(0)), viewer: (await texts('[data-cy="canonical-document-viewer"]')).map((t) => t.slice(0, 260)) }); await picture(now, `press ${title}`); await now.page.keyboard.press('Escape'); await wait(500); await cy('main-tab-conversation').first().click()
}
async function line(id, title, what = 'open') {
  await go(id)
  const did = await now.page.evaluate(([title, what]) => { const e = [...document.querySelectorAll('[data-cy="shown-file"]')].filter((x) => x.innerText.includes(title)).at(-1), b = e?.querySelector(`[data-cy="shown-file-${what}"]`); if (!e) return 'no such line'; if (!b) return 'no such press: ' + [...e.querySelectorAll('button, a')].map((x) => `${x.dataset.cy} ${x.innerText}`).join(' / '); b.scrollIntoView(); b.click(); return `pressed ${b.innerText}` }, [title, what]); await wait(2000)
  say(`LINE ${title} ${what}`, { did, system: await now.app.evaluate(() => globalThis.walkOpened.splice(0)), viewer: (await texts('[data-cy="canonical-document-viewer"]')).map((t) => t.slice(0, 260)), failed: await texts('[data-cy="shown-file-failed"]') }); await picture(now, `line ${title} ${what}`); await now.page.keyboard.press('Escape'); await wait(500)
}
const readNow = async (title) => { const one = (await list()).find((d) => d.title === title); say(`READ ${title}`, one === undefined ? 'not listed' : await now.page.evaluate((id) => window.api.runtime.readResource({ resourceId: id }).then((r) => JSON.stringify(r).slice(0, 240)), one.id)) }
try {
  mkdirSync(join(home, 'bakery'), { recursive: true }); const shop = realpathSync(join(home, 'bakery')), put = (name, text) => { writeFileSync(join(shop, name), text); return join(shop, name) }
  now = await open()
  const added = await now.page.evaluate((p) => window.api.runtime.addProviderConnection({ provider: p, kindId: `${p}-api-key`, name: 'Walk key', fields: { key: p === 'claude' ? 'sk-ant-fictional-walk-not-a-real-key' : 'sk-fictional-walk-not-a-real-key' } }).then(() => 'added', (e) => `refused ${e}`), provider)
  say('connection', added); await now.page.reload(); await wait(3000); await watch()
  const one = await start('hello'), two = await start('hello from the second one'); await files('first day', one)
  const progress = put('progress.md', '# Website progress\n\nThe home page is ready.\n'); put('prices.html', '<title>Prices and opening hours</title><p>Rye 3</p>'); put('oven.zip', 'PK')
  await call(one, 'find_shown', {}); await call(one, 'show_to_person', { target: progress, about: "what's done and what's next" }); await files('one shown', one, two); await press('Website progress')
  put('progress.md', '# Website progress\n\nThe home page and the weekend menu are ready.\n'); await call(two, 'find_shown', { words: 'progress' }); await call(two, 'show_to_person', { target: progress, what_changed: 'The menu is ready' }); await files('shown again', one, two); await press('Website progress'); await readNow('Website progress')
  await call(one, 'show_to_person', { target: join(shop, 'prices.html') }); await call(one, 'show_to_person', { target: join(shop, 'oven.zip'), title: 'The oven files' }); await call(one, 'show_to_person', { target: shop }); await call(one, 'show_to_person', { target: 'https://bakery.example/menu' }); await call(one, 'read_document', { resource: progress })
  await files('six kinds', one); await press('Prices and opening hours'); await press('The oven files'); await line(two, 'Website progress'); await line(one, 'Prices and opening hours'); await line(one, 'Prices and opening hours', 'reveal'); await line(one, 'The oven files'); await line(one, 'The oven files', 'reveal'); await line(one, 'bakery'); await line(one, 'bakery', 'reveal')
  // Once for real: the page goes to this Mac's own browser.
  const page = (await list()).find((d) => d.name === 'prices.html'); await now.app.evaluate(({ shell }) => { shell.openPath = globalThis.walkReal }); say('OPENED FOR REAL', await now.page.evaluate((id) => window.api.runtime.openDocument({ id }), page.id)); await wait(8000)
  say('PROGRAMS OPEN', execFileSync('bash', ['-c', "ps -axo comm | grep -E '/Safari$|/Finder$|Google Chrome$|/TextEdit$' | sed 's#.*/##' | sort | uniq -c"], { encoding: 'utf8' }).trim()); await watch()
  unlinkSync(join(shop, 'oven.zip')); unlinkSync(progress); await files('two deleted', one, two); await line(two, 'Website progress'); put('progress.md', '# Website progress\n\nBack again.\n'); await files('one came back', one); await readNow('Website progress')
  await now.app.close(); now = await open(); await wait(3000); await watch(); await files('opened again', one, two); await call(one, 'find_shown', {})
} catch (error) { failed = true; say('FAILED', String(error?.stack ?? error).slice(0, 900)); if (now) await picture(now, 'failed').catch(() => {}) }
await now?.app.close().catch(() => {}); standin.kill(); process.exit(failed ? 1 : 0)
