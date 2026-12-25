// The walk's hands and eyes, over the app's debugging port. Env: PORT, SHOTS, SRV (the server's control command), REPO (for playwright).
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const { chromium } = createRequire(join(process.env.REPO, 'apps/desktop/package.json'))('playwright')
const t0 = Date.now(), SHOTS = process.env.SHOTS; mkdirSync(SHOTS, { recursive: true })
export const clock = () => new Date().toISOString().slice(11, 19)
export const log = (...said) => console.log(clock(), ...said)
export let page = null
export const pointAt = (window) => { page = window }
export const wait = (ms) => new Promise((r) => setTimeout(r, ms))
export const srv = (...args) => { const [cmd, ...first] = JSON.parse(process.env.SRV); try { return execFileSync(cmd, [...first, ...args], { encoding: 'utf8', timeout: 60000 }).trim() } catch (e) { return `FAILED ${e.stdout ?? ''}${String(e.stderr ?? e).slice(0, 300)}` } }
export const shot = async (name) => { await page.screenshot({ path: join(SHOTS, `${name}.png`) }).catch((e) => log('no picture', name, String(e).slice(0, 100))) }
export const words = async (sel = 'body') => (await page.locator(sel).first().innerText({ timeout: 4000 }).catch(() => `(no ${sel})`)).replace(/\s+/g, ' ').trim()
export const all = async (sel) => (await page.locator(sel).allInnerTexts().catch(() => [])).map((t) => t.replace(/\s+/g, ' ').trim())
export const press = (sel) => page.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent) ?? document.querySelector(sel); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.click(); return 'ok' }, sel)
export const pressWords = (text, within = 'body') => page.evaluate(([text, within]) => { const b = [...document.querySelectorAll(`${within} button, ${within} [role=button], ${within} a, ${within} [role=menuitem]`)].find((e) => e.offsetParent && e.innerText.trim().replace(/\s*\(\d+\)$/, '') === text); if (!b) return 'none'; b.click(); return 'ok' }, [text, within])
export const until = async (test, s = 30) => { const from = Date.now(); while (Date.now() - from < s * 1000) { if (await Promise.resolve(test()).catch(() => false)) return ((Date.now() - from) / 1000).toFixed(1) + 's'; await wait(400) } return `NOT in ${s}s` }
const file = join(SHOTS, 'conversations.json'); export const conv = (() => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return {} } })()
const keep = () => writeFileSync(file, JSON.stringify(conv))
export const ids = () => page.evaluate(() => [...document.querySelectorAll('[data-cy^=open-session-]')].map((e) => e.dataset.cy.slice(13)))
export const go = async (name) => { const r = await press(`[data-cy="open-session-${conv[name]}"]`); await wait(900); return r }
export const talk = async () => (await words('[data-cy=transcript]')).slice(-700)
export const header = () => words('[data-cy=session-header]')
export const see = async (what, name) => { if (name) await go(name); log(`SEE ${what} | HEADER ${await header()} | BLOCKED ${JSON.stringify(await all('[data-cy=send-blocked]'))} | TALK …${await talk()}`); await shot(what) }
export const answers = async () => ((await words('[data-cy=transcript]')).match(/Answer \d+\./g) ?? []).length
export const say = async (name, text, answered = 40) => { await go(name); await until(async () => !/Disconnected/.test(await header()), 35); const before = await answers(); await page.locator('[data-cy=prompt-input]').first().fill(text, { timeout: 5000 }).catch((e) => log('the box takes no words', String(e).slice(0, 80))); await wait(300); let did = await press('[data-cy=send-prompt]'); if (did === 'none') did = 'queued ' + (await press('[data-cy=queue-prompt]')); const took = answered && conv[name] ? await until(async () => (await answers()) > before, answered) : 'not waited'; log('SAY', name, did, 'answer', took, '|', text.slice(0, 110)); return took }
export const providers = async (P) => { await press('[data-cy=rail-settings]'); await wait(600); await press('[data-cy=settings-tab-providers]'); await wait(600); await press(`[data-cy=provider-tile-${P}]`); await wait(1000) }
export const card = (P) => `[data-cy=provider-card][data-provider=${P}] `
export const connections = () => page.evaluate(() => window.api.runtime.providerConnections().then((l) => l.map((x) => ({ id: x.id, name: x.name, provider: x.provider, host: x.host ?? x.sshHost ?? null }))))
const modelOf = (P) => (P === 'claude' ? 'haiku' : '.')
export const pick = async (P, name) => {
  const did = [], opened = () => page.evaluate((q) => document.querySelector(q) !== null, `[data-cy=model-picker-choose-${P}]`); for (let n = 0; n < 12 && !(await opened()); n++) { did.push(await press('[data-cy=model-picker-face]')); await wait(900) } did.push(await press(`[data-cy=model-picker-choose-${P}]`)); await wait(500)
  did.push(await until(() => page.evaluate((name) => { const l = [...document.querySelectorAll('[data-cy=model-picker-connection]')].find((e) => e.textContent.includes(name)); if (!l) return false; (l.querySelector('input') ?? l).click(); return true }, name), 40))
  did.push(await until(() => page.evaluate((m) => { const r = [...document.querySelectorAll('[data-cy=model-picker-row]')].find((x) => new RegExp(m, 'i').test(x.dataset.model)); if (!r) return false; (r.querySelector('input') ?? r).click(); return true }, modelOf(P)), 40))
  await wait(400); return did.join(' ')
}
export const begin = async (name, P, connection, text, { folder, mode = 'ask', answered = 60, picture = true } = {}) => {
  const before = new Set(await ids()); await press('[data-cy=new-conversation]'); await until(async () => (await page.locator('[data-cy=model-picker-face]').count()) > 0)
  const picked = await pick(P, connection); if (picture) await shot(`${name}-picker`); await press('[data-cy=model-picker-take]'); await wait(700)
  await page.locator('[data-cy=prompt-input]').first().fill(text).catch(() => {}); await press(`[data-cy=choose-${mode}]`); await wait(300)
  if (folder !== undefined) await until(async () => (await page.locator('[data-cy=server-folder]').count()) > 0, 10); const asksFolder = await page.locator('[data-cy=server-folder]').count(); if (asksFolder) await page.locator('[data-cy=server-folder]').first().fill(folder ?? '')
  if (picture) await shot(`${name}-new`); const free = await until(async () => !(await page.locator('[data-cy=send-prompt]').first().isDisabled())), sent = await press('[data-cy=send-prompt]'), pressed = Date.now()
  const row = await until(async () => (conv[name] = (await ids()).find((id) => !before.has(id))) !== undefined || (Date.now() - pressed > 9000 && /launch didn.t start/.test(await words('main'))), 40); keep()
  const took = answered && conv[name] ? await until(async () => (await answers()) > 0 || /turn failed|Not logged in/.test(await talk()), answered) : 'not waited'
  log('BEGIN', name, 'on', connection, '| picked', picked, '| folder field', asksFolder, '| free', free, sent, '| row', row, '| answer', took, '| blocked', JSON.stringify(await all('[data-cy=send-blocked]')))
}
/** The number on the app's Dock icon, as macOS holds it; on Windows there is none to read here. */
export const badge = () => { if (process.platform !== 'darwin') return 'not read'; try { return execFileSync('/usr/bin/lsappinfo', ['info', '-only', 'StatusLabel', readFileSync(join(SHOTS, '..', 'app.pid'), 'utf8').trim()], { encoding: 'utf8' }).trim().replace(/\s+/g, ' ') || 'none' } catch (e) { return 'FAILED ' + String(e).slice(0, 120) } }
