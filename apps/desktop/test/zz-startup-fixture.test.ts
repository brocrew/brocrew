import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createRoutingParentIndex } from '../src/main/db/routing-parent-index'
import { seedWindowWorkspace } from './helpers/fictional-window-workspace'

it.runIf(process.env.STARTUP_FIXTURE !== undefined)('makes the fictional startup workspace', () => {
  if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted') throw new Error('Hosted runner required')
  const file = process.env.STARTUP_FIXTURE!
  const db = openDatabase(file)
  try {
    applyMigrations(db, join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations'))
    db.pragma('journal_mode = DELETE')
    db.pragma('synchronous = OFF')
    createRoutingParentIndex(db)
    const seed = seedWindowWorkspace(db, dirname(file), {
      conversations: Number(process.env.STARTUP_FIXTURE_CONVERSATIONS ?? 1960),
      givenPieces: Number(process.env.STARTUP_FIXTURE_GIVEN_PIECES ?? 7840),
      turnsPerConversation: Number(process.env.STARTUP_FIXTURE_TURNS ?? 59),
    })
    db.pragma('journal_mode = WAL')
    console.log(JSON.stringify({ ...seed, bytes: statSync(file).size }))
  } finally {
    db.close()
  }
}, 1_200_000)
