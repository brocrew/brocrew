// Scratch (never merged): why one commit of the fold checkpoint takes seconds on a hosted Windows machine.
// The same kind of writes (about 1,000 rows of a few KB, in batches of at most 100 rows, one transaction each) into a
// copy of a 2.4 GB database, as the app opens it; each variant on a fresh copy.
//   node commit-probe.mjs <base database> <work folder> <evidence folder>
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const [BASE_DB, WORK, OUT] = process.argv.slice(2)
mkdirSync(WORK, { recursive: true })
mkdirSync(OUT, { recursive: true })
const WIN = process.platform === 'win32'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const say = (...parts) => {
  const line = `[${new Date().toISOString()}] ${parts.join(' ')}`
  console.log(line)
  appendFileSync(join(OUT, 'probe.log'), `${line}\n`)
}
const TABLE = `CREATE TABLE IF NOT EXISTS window_fold_checkpoint (
  fold TEXT NOT NULL, session_id TEXT NOT NULL, made_by TEXT NOT NULL, generation INTEGER NOT NULL,
  newest INTEGER, fold_rows INTEGER NOT NULL, answer BLOB NOT NULL, PRIMARY KEY (session_id, fold)
) WITHOUT ROWID`
const FOLDS = ['pieces', 'routes', 'question-states', 'reconciliation', 'messages']

function copy(from, to) {
  rmSync(to, { force: true })
  rmSync(`${to}-wal`, { force: true })
  rmSync(`${to}-shm`, { force: true })
  const began = Date.now()
  const done = WIN
    ? spawnSync('cmd.exe', ['/c', 'copy', '/Y', from.replace(/\//g, '\\'), to.replace(/\//g, '\\')], { windowsHide: true })
    : spawnSync('cp', [from, to])
  if (done.status !== 0) throw new Error('copy failed')
  return Math.round((Date.now() - began) / 100) / 10
}
async function settle() {
  if (WIN) spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Write-VolumeCache -DriveLetter C'], { windowsHide: true, timeout: 300_000 })
  else spawnSync('sync')
  await sleep(20_000)
}
async function variant(name, { settled, autocheckpoint, passiveAfter, synchronous, backup }) {
  const file = join(WORK, `${name}.sqlite`)
  const copySeconds = copy(BASE_DB, file)
  if (settled) await settle()
  if (backup !== undefined) {
    // As an install does: after the data is quiet, a backup of it is made, then the build starts and writes.
    const began = Date.now()
    const made = spawnSync('cp', backup === 'clone' ? ['-c', file, `${file}.backup`] : [file, `${file}.backup`])
    say(name, 'backup', backup, 'status', made.status, 'in', Math.round((Date.now() - began) / 100) / 10, 's')
  }
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA journal_size_limit = 8388608')
  db.exec(`PRAGMA wal_autocheckpoint = ${autocheckpoint}`)
  db.exec('PRAGMA foreign_keys = ON')
  if (synchronous !== undefined) db.exec(`PRAGMA synchronous = ${synchronous}`)
  db.exec(TABLE)
  const sync = db.prepare('PRAGMA synchronous').get()
  const sessions = db.prepare('SELECT id FROM provider_session ORDER BY id LIMIT 220').all().map((row) => row.id)
  const upsert = db.prepare('INSERT OR REPLACE INTO window_fold_checkpoint (fold, session_id, made_by, generation, newest, fold_rows, answer) VALUES (?, ?, ?, 0, 1, 1, ?)')
  const rows = []
  for (const id of sessions) for (const fold of FOLDS) rows.push([fold, id, 'probe', Buffer.alloc(2048 + ((rows.length * 7919) % 14000), rows.length % 251)])
  const commits = []
  const began = performance.now()
  for (let at = 0; at < rows.length; at += 100) {
    const t0 = performance.now()
    db.exec('BEGIN IMMEDIATE')
    for (const row of rows.slice(at, at + 100)) upsert.run(...row)
    const t1 = performance.now()
    db.exec('COMMIT')
    commits.push({ rows: Math.min(100, rows.length - at), statementsMs: Math.round(t1 - t0), commitMs: Math.round(performance.now() - t1) })
    await sleep(5)
  }
  const writesMs = Math.round(performance.now() - began)
  let passive = null
  if (passiveAfter) {
    const t0 = performance.now()
    db.exec('PRAGMA wal_checkpoint(PASSIVE)')
    passive = Math.round(performance.now() - t0)
  }
  db.close()
  const result = { name, settled, autocheckpoint, synchronous: JSON.stringify(sync), copySeconds, rows: rows.length, writesMs, commits, passiveCheckpointMs: passive, dbMB: Math.round(statSync(file).size / 1e6) }
  say(name, JSON.stringify({ ...result, commits: result.commits.map((c) => c.commitMs).join(',') }))
  rmSync(file, { force: true })
  rmSync(`${file}.backup`, { force: true })
  rmSync(`${file}-wal`, { force: true })
  rmSync(`${file}-shm`, { force: true })
  return result
}
const results = []
if (WIN) {
  for (let round = 1; round <= 2; round++) {
    results.push(await variant(`fresh-copy-as-the-app-r${round}`, { settled: false, autocheckpoint: 250 }))
    results.push(await variant(`settled-as-the-app-r${round}`, { settled: true, autocheckpoint: 250 }))
    results.push(await variant(`fresh-copy-no-inline-checkpoint-r${round}`, { settled: false, autocheckpoint: 0, passiveAfter: true }))
    results.push(await variant(`settled-no-inline-checkpoint-r${round}`, { settled: true, autocheckpoint: 0, passiveAfter: true }))
    results.push(await variant(`fresh-copy-synchronous-normal-r${round}`, { settled: false, autocheckpoint: 250, synchronous: 'NORMAL' }))
  }
} else {
  for (let round = 1; round <= 3; round++) {
    results.push(await variant(`mac-no-backup-r${round}`, { settled: true, autocheckpoint: 250 }))
    results.push(await variant(`mac-apfs-clone-backup-r${round}`, { settled: true, autocheckpoint: 250, backup: 'clone' }))
    results.push(await variant(`mac-ordinary-copy-backup-r${round}`, { settled: true, autocheckpoint: 250, backup: 'copy' }))
  }
}
writeFileSync(join(OUT, 'probe.json'), JSON.stringify(results, null, 1))
