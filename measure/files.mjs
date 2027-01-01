// files.mjs <label>: every sign-in file on this throwaway Mac that the walk could write: which account and which made-up sign-in it holds.
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'
const HOME = process.env.HOME, OUT = process.env.OUT, rows = []
const walk = (d, depth = 0) => { let list; try { list = readdirSync(d, { withFileTypes: true }) } catch { return }
  for (const e of list) { const p = join(d, e.name)
    if (/auth.*\.json/.test(e.name) && !e.isDirectory()) rows.push(p)
    else if (e.isDirectory() && depth < 9 && !/^(sessions|skills|Cache|Code Cache|node_modules|GPUCache|logs)$/.test(e.name)) walk(p, depth + 1) } }
walk(`${OUT}/data`); walk(`${HOME}/.codex`); walk(`${HOME}/Library/Application Support`)
const short = (p) => p.replace(`${OUT}/data`, 'DATA').replace(HOME, '~')
const holds = (p) => { try { const a = JSON.parse(readFileSync(p, 'utf8')), t = a.tokens; if (!t) return `keys=${Object.keys(a).join(',')}`; const c = JSON.parse(Buffer.from(t.access_token.split('.')[1], 'base64url')); return `account=${t.account_id} sign-in=${c.made_up_signin}` } catch (e) { return `unreadable ${e.code ?? e.name}` } }
console.log(`--- sign-in files ${process.argv[2]}`)
for (const p of [...new Set(rows)].sort()) { const s = lstatSync(p); console.log(short(p), s.isSymbolicLink() ? `-> ${short(readlinkSync(p))}` : `written ${s.mtime.toISOString().slice(11, 19)}`, holds(p)) }
