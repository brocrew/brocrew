import { strict as assert } from 'node:assert'
import { writeSync } from 'node:fs'
import { join } from 'node:path'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { openDatabase } from '../../src/main/db/connection'
import { applyMigrations } from '../../src/main/db/migrate'
import { createSessionStore } from '../../src/main/db/session-store'
import { agentCallerId } from '../../src/main/runtime/agent-tools'
import { RuntimeHost } from '../../src/main/runtime/runtime-host'
import {
  fixtureProviderConfig,
  neutralHostDeps,
  RecordingSink,
  syntheticProviderHome,
} from '../lib/host-fixture'

async function main() {
  const [root, migrations] = process.argv.slice(2)
  assert(root && migrations)
  const db = openDatabase(join(root, 'brobot2.sqlite'))
  applyMigrations(db, migrations)
  const store = createSessionStore(db)
  const title = 'Sort the fictional letters'
  const started: { giver?: string } = {}
  let nextId = 0
  const host = new RuntimeHost({
    ...neutralHostDeps(() => root),
    store,
    createRuntime: (provider) => new FakeRuntime(provider),
    prepareProviderHome: syntheticProviderHome(() => root),
    providerHomePath: (provider, profileId) => join(root, 'provider-homes', profileId, provider),
    resolveCwd: () => root,
    newSessionId: () => `sess_${++nextId}`,
    readProviderConfig: fixtureProviderConfig,
    announce: ({ what }) => {
      const { giver } = started
      if (what !== 'work' || giver === undefined || db.inTransaction) return
      const given = store.piecesGivenBy(giver).find((row) => row.title === title)
      if (given === undefined) return
      writeSync(1, JSON.stringify({ giver, piece: given.piece, holder: given.owner }))
      process.exit(73)
    },
  })
  const window = new RecordingSink('webContents:1')
  const giver = (await host.createSession({ provider: 'claude', profileId: 'lead' }, window))
    .sessionId
  started.giver = giver
  const holder = (await host.createSession({ provider: 'claude', profileId: 'worker' }, window))
    .sessionId
  const result = await host.giveWork(
    {
      profile: 'worker',
      to: host.addressOf(holder),
      title,
      brief: 'Put the fictional letters in date order.',
      definition_of_done: 'Every letter is dated and in order.',
    },
    { ownerId: agentCallerId(giver) },
  )
  throw new Error(`Did not reach the committed give: ${JSON.stringify(result)}`)
}

void main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
