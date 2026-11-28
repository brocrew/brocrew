import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openDatabase } from '../src/main/db/connection'
import { createSessionStore } from '../src/main/db/session-store'
import { bundleAWorker } from './helpers/bundle-a-worker'
import { migrationsFolder } from './lib/host-fixture'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

const scratch = hostsOverAScratchDatabase('fictional-give-restart-')

it('keeps both sides of an assigned task if main exits as the give commits', async () => {
  const root = scratch.folder('fictional-give-child-')
  const child = await bundleAWorker('test/fixtures/give-ends-with-main.child.ts', root, 'give.cjs')
  const witness = await new Promise<{ giver: string; piece: string; holder: string }>(
    (resolve, reject) => {
      execFile(
        process.execPath,
        [child, root, migrationsFolder],
        { timeout: 30_000 },
        (error, stdout, stderr) => {
          if (error?.code !== 73)
            return reject(
              new Error(`The fixture did not exit at the give: ${String(error)}\n${stderr}`),
            )
          try {
            resolve(JSON.parse(stdout))
          } catch (parseError) {
            reject(parseError)
          }
        },
      )
    },
  )

  const db = scratch.alsoClose(openDatabase(join(root, 'brobot2.sqlite'), { fileMustExist: true }))
  const store = createSessionStore(db)
  scratch.host({ store })
  expect(store.piecesGivenBy(witness.giver)).toContainEqual(
    expect.objectContaining({ piece: witness.piece, owner: witness.holder }),
  )
  expect(
    store
      .events(witness.holder)
      .filter(({ event }) => event.type === 'work_given' && event.piece === witness.piece),
  ).toHaveLength(1)
  expect(
    store
      .events(witness.giver)
      .filter(({ event }) => event.type === 'work_sent' && event.piece === witness.piece),
  ).toHaveLength(1)
}, 60_000)
