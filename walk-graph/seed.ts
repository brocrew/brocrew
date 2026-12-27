import { mkdirSync, statfsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { seedWindowWorkspacePieces } from './fictional-pieces'

const [root, repo] = process.argv.slice(2)
if (!root || !repo || process.env.GITHUB_ACTIONS !== 'true') throw new Error('Hosted scratch fixture only')
mkdirSync(root, { recursive: true })
const disk = statfsSync(root)
const freeGiB = disk.bavail * disk.bsize / 1024 ** 3
if (freeGiB < 8) throw new Error('Insufficient scratch space for the event-count fixture')
const fullPayloads = freeGiB >= 52
const file = join(root, 'brobot2.sqlite')
const db = openDatabase(file)
try {
  applyMigrations(db, join(repo, 'apps/desktop/src/main/db/migrations'))
  // Only the disposable seed uses this mode. The app opens the finished ledger in WAL mode.
  db.pragma('journal_mode = DELETE')
  db.pragma('synchronous = OFF')
  const stats = seedWindowWorkspacePieces(db, root, {
    conversations: 1960, turnsPerConversation: 59, deltas: 80, pieces: 20,
  }, fullPayloads)
  db.prepare('UPDATE provider_session SET updated_at = ? WHERE id = ?')
    .run(Date.now(), 'fictional-scale-0')
  db.pragma('journal_mode = WAL')
  console.log(JSON.stringify({ ...stats, fixtureBytes: statSync(file).size, freeGiB, fullPayloads }))
} finally {
  db.close()
}
