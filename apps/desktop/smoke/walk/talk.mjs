// What both parts of the walk share: a connection, conversations, tool calls, sizes, and what a person can read.
import { heard, open, out, picture, say, until, wait, win } from './app.mjs'
export const provider = process.argv[2]
export const now = {}
export const tidy = (t) => t.replace(/\s+/g, ' ').trim()
export const texts = async (sel) => (await now.page.locator(sel).allInnerTexts().catch(() => [])).map(tidy).filter(Boolean)
const cy = (name) => now.page.locator(`[data-cy="${name}"]`)
export { cy, out, picture, say, until, wait, win }
const idle = () => until('the turn to end', 120_000, async () => (await cy('session-status').first().getAttribute('data-status').catch(() => null)) === 'idle').catch(async (e) => say('NOT IDLE', String(e).slice(0, 120)))
export const press = (sel, text = '') => now.page.evaluate(([sel, text]) => { const e = [...document.querySelectorAll(sel)].filter((x) => x.offsetParent && x.innerText.includes(text)).at(-1); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.scrollIntoView({ block: 'center' }); e.focus(); e.click(); return 'pressed' }, [sel, text])
export async function begin() {
  Object.assign(now, await open())
  const added = await now.page.evaluate((p) => window.api.runtime.addProviderConnection({ provider: p, kindId: `${p}-api-key`, name: 'Walk key', fields: { key: p === 'claude' ? 'sk-ant-fictional-walk-not-a-real-key' : 'sk-fictional-walk-not-a-real-key' } }).then((r) => r?.connection?.id ?? r?.id ?? JSON.stringify(r).slice(0, 200), (e) => `refused ${e}`), provider)
  say('connection', added); now.connection = added; await now.page.reload(); await wait(3000)
  now.errors = []; now.page.on('pageerror', (e) => now.errors.push(String(e).slice(0, 220)))
  await now.app.evaluate(({ shell }) => { globalThis.walkOpened = []; globalThis.walkReal = { openPath: shell.openPath.bind(shell), show: shell.showItemInFolder.bind(shell) }; shell.openPath = async (x) => { globalThis.walkOpened.push(`opened ${x}`); return '' }; shell.openExternal = async (x) => { globalThis.walkOpened.push(`browser ${x}`) }; shell.showItemInFolder = (x) => { globalThis.walkOpened.push(`in its folder ${x}`) } })
  now.cdp = await now.app.context().newCDPSession(now.page)
}
export const system = () => now.app.evaluate(() => globalThis.walkOpened.splice(0))
/** The window's inner size in Windows' own units, at its scaling: 1.5 is 150 percent. */
export async function size(width, height, scale = Number(process.env.WALK_SCALE || 1)) {
  await now.cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {}); await now.app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setPosition(0, 0); b.setContentSize(w, h) }, [width, height]); await wait(1200)
  const is = () => now.page.evaluate(() => `${innerWidth} x ${innerHeight} at ${devicePixelRatio}`), real = await is()
  if (real.startsWith(`${width} x`)) return `${real}, the real window`
  await now.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false }); await wait(900); return `${await is()}, simulated: the real one stayed ${real}`
}
/** Whether the title bar's own things keep clear of the system's buttons. */
export const titleBar = () => now.page.evaluate(() => { const o = navigator.windowControlsOverlay, a = o?.getTitlebarAreaRect?.(), els = [...document.querySelectorAll('body *')].filter((e) => { const b = e.getBoundingClientRect(); return b.height > 0 && b.top < 30 && b.bottom <= 34 && b.width > 0 && b.width < 400 && (e.matches('button, a') || [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) }); return { free: a ? `${Math.round(a.x)} to ${Math.round(a.x + a.width)} of ${innerWidth}` : 'no overlay', last: Math.round(Math.max(0, ...els.map((e) => e.getBoundingClientRect().right))), first: Math.round(Math.min(...els.map((e) => e.getBoundingClientRect().left))) } })
export async function start(text) {
  await cy('new-conversation').first().click()
  const surface = cy('new-conversation-surface'); await surface.waitFor({ state: 'visible' }); await surface.locator('[data-cy="model-picker-face"]').click()
  const panel = cy('model-picker-panel'); await panel.waitFor({ state: 'visible' })
  const choice = panel.locator(`[data-cy="model-picker-choose-${provider}"]`); if (await choice.count()) await choice.check()
  await panel.locator('[data-cy="model-picker-connection"]', { hasText: 'Walk key' }).locator('input').check()
  const list = panel.locator('[data-cy="model-picker-row"]'); await list.first().waitFor({ state: 'visible', timeout: 120_000 })
  const models = await list.evaluateAll((all) => all.map((row) => row.dataset.model)), model = models.find((m) => /haiku|luna/i.test(m)) ?? models[0]; now.model = model
  await panel.locator(`[data-cy="model-picker-row"][data-model="${model}"] input`).first().check(); await panel.locator('[data-cy="model-picker-take"]').click()
  await surface.locator('[data-cy="choose-ask"]').click(); await surface.locator('[data-cy="prompt-input"]').fill(text); await surface.locator('[data-cy="send-prompt"]').click()
  await until(`an answer to ${text}`, 180_000, () => heard().find((h) => h.kind === provider && h.words.at(-1) === text)); await idle()
  return now.page.locator('[data-session-id]:has([data-cy="transcript"])').first().getAttribute('data-session-id')
}
export const go = async (id) => { await now.page.locator(`[data-cy="open-session-${id}"]`).first().click(); await wait(900) }
export async function call(id, tool, args) {
  await go(id); await press('[data-cy="main-tab-conversation"]'); const before = heard().length; await cy('prompt-input').first().fill(`CALL ${tool} ${JSON.stringify(args)}`); await cy('send-prompt').first().click()
  let asked = false
  const got = await until(`${tool} to answer`, 120_000, async () => { const card = cy('permission-allow'); if (await card.count()) { asked = true; await card.last().click().catch(() => {}) } return heard().slice(before).find((h) => h.kind === provider && /^Tool answer/.test(h.said)) })
  await idle(); await wait(500); say(`${tool} ${JSON.stringify(args).slice(0, 130)}`, { asked, said: got.said.slice(0, 260) })
}
/** Words a person of this system shouldn't meet: the other system's keys and file manager. */
export async function wrongWords(where) {
  const found = await now.page.evaluate((win) => {
    const wrong = win ? /[⌘⇧⌥]|\bFinder\b|\bCmd\b|\bTrash\b/ : /\bCtrl\b|\bExplorer\b|Recycle Bin/, all = new Set()
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('[data-cy="transcript"]') || !(e.offsetParent || e.getClientRects().length)) continue
      for (const t of [...[...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data), e.title, e.ariaLabel, e.placeholder, e.getAttribute('aria-keyshortcuts')]) if (t && wrong.test(t)) all.add(`${e.dataset.cy ?? e.className?.baseVal ?? e.className ?? e.tagName}: ${t.trim().slice(0, 90)}`)
    }
    return [...all]
  }, win)
  if (found.length) say(`WRONG WORDS ${where}`, found.slice(0, 14)); return found.length
}
/** Words that don't fit: cut by their own box, or reaching out of the window. */
export async function cut(where) {
  const found = await now.page.evaluate(() => {
    const all = []
    for (const e of document.querySelectorAll('body *')) {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('').replace(/\s+/g, ' ').trim(); if (!own || !e.getClientRects().length) continue
      const box = e.getBoundingClientRect(), style = getComputedStyle(e); if (box.width === 0 || style.visibility === 'hidden' || Number(style.opacity) === 0 || e.closest('.sr-only, .visually-hidden')) continue
      const name = `${e.dataset.cy ?? e.closest('[data-cy]')?.dataset.cy ?? ''}|${own.slice(0, 48)}`
      if (style.overflowX !== 'visible' && e.scrollWidth - e.clientWidth > 1 && box.width > 2) all.push(`cut ${e.clientWidth} of ${e.scrollWidth} ${name}`)
      else if (style.overflowY !== 'visible' && e.scrollHeight - e.clientHeight > 3 && !/auto|scroll/.test(style.overflowY) && box.height > 2) all.push(`cut in height ${e.clientHeight} of ${e.scrollHeight} ${name}`)
      else if (box.right > innerWidth + 1 && !e.closest('[data-cy="forest"], [data-cy="conversation-graph"]')) all.push(`beyond the window by ${Math.round(box.right - innerWidth)} ${name}`)
    }
    return [...new Set(all)]
  })
  say(`CUT ${where}`, found.slice(0, 30)); return found
}
export const viewer = async () => ({ says: (await texts('[data-cy="canonical-document-viewer"]')).map((t) => t.slice(0, 200)), inThePanel: await cy('panel-preview').count(), drawn: await now.page.evaluate(() => [...document.querySelectorAll('[data-cy="canonical-document-viewer"] :is(img, iframe, embed, object)')].map((e) => `${e.tagName} ${e.naturalWidth ?? ''} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`)) })
export const focus = () => now.page.evaluate(() => `${document.activeElement?.dataset?.cy ?? document.activeElement?.tagName} ${(document.activeElement?.ariaLabel ?? document.activeElement?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 50)}`)
