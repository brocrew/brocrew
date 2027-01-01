// What the app wrote down about turns it cut, read after the preservation check: node cut-rows.mjs <summary.json> <out>
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const id = JSON.parse(readFileSync(process.argv[2], 'utf8')).crashMidStart?.sessionId
const db = new DatabaseSync(join(process.env.APPDATA, '@brobot2', 'desktop', 'brobot2.sqlite'), { readOnly: true })
const all = (sql, ...args) => { try { return db.prepare(sql).all(...args) } catch (error) { return String(error) } }
const found = {
  id,
  cuts: all('SELECT * FROM cut_turn'),
  lives: all('SELECT * FROM cut_life'),
  events: all("SELECT ordinal, type, created_at, substr(payload, 1, 500) AS payload FROM events WHERE session_id = ? AND type NOT IN ('activity', 'trace', 'provider_noise') ORDER BY ordinal", id),
}
writeFileSync(process.argv[3], JSON.stringify(found, null, 1))
console.log(JSON.stringify({ id, cuts: found.cuts, lives: found.lives }))
