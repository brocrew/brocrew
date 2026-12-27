import { performance } from 'node:perf_hooks'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase } from '../../src/main/db/connection'
import { createSessionStore } from '../../src/main/db/session-store'
import { ConversationInspection } from '../../src/main/runtime/host-split/conversation-inspection'

const [root, receipt] = process.argv.slice(2)
if (!root || !receipt || process.env.GITHUB_ACTIONS !== 'true') {
  throw new Error('Hosted scratch fixture only')
}
const db = openDatabase(join(root, 'brobot2.sqlite'), { fileMustExist: true })
try {
  const store = createSessionStore(db)
  const sessionId = 'fictional-scale-0'
  const inspection = new ConversationInspection(
    { store } as ConstructorParameters<typeof ConversationInspection>[0],
    { liveSessionForHistory: () => undefined } as ConstructorParameters<typeof ConversationInspection>[1],
  )
  const latest = inspection.historyWindow(sessionId, {})
  if (!latest.hasOlder) throw new Error('No earlier page in the fixture')
  const samples = []
  for (let round = 0; round < 5; round++) {
    let before = latest.from
    for (let page = 0; page < 4; page++) {
      const start = performance.now()
      const reading = inspection.historyWindow(sessionId, { before })
      const ms = performance.now() - start
      if (reading.from >= before || reading.entries.length === 0) {
        throw new Error('The history cursor failed to advance')
      }
      samples.push({ round, page, before, from: reading.from, events: reading.entries.length, ms })
      before = reading.from
    }
  }
  const result = { latestEvents: latest.entries.length, latestFrom: latest.from, samples }
  writeFileSync(receipt, JSON.stringify(result, null, 2))
  console.log('Earlier history in main', JSON.stringify(result))
} finally {
  db.close()
}
