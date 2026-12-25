// Holds the lock that lets only one plugin service run, on a test machine only. While it's held, every
// plugin service the apps start gives up at once, as if another one were still starting.
// usage: node hold.mjs <plugin root> <seconds>      (Node 22.13 or newer)
// <plugin root> is the folder that holds "supervisor/owner-lock.sqlite".
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
const [root, seconds] = process.argv.slice(2), at = () => new Date().toISOString()
const lock = join(root, 'supervisor', 'owner-lock.sqlite'), record = join(root, 'supervisor', 'owner.json')
if (!existsSync(lock)) throw new Error(`no lock file yet; start the app once and let its service stop: ${lock}`)
const phase = () => { try { return JSON.parse(readFileSync(record, 'utf8')).phase } catch { return 'no record' } }
console.log(at(), 'the last service is recorded as:', phase())
const db = new DatabaseSync(lock)
db.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE') // fails if a service is running: that one must stop first
console.log(at(), `holding for ${seconds} s`)
setTimeout(() => { db.exec('ROLLBACK'); db.close(); console.log(at(), 'let go; recorded as:', phase()) }, Number(seconds) * 1000)
