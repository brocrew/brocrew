import { afterEach, expect, it } from 'vitest'
import { MainThreadWork } from '../src/main/stall-watch'
import { RecordingSink } from './lib/host-fixture'
import { F093World } from './lib/f093-host'

/**
 * 1572 · a look froze Majid's main thread for 0.7–0.9 s with almost none of it in a named store
 * call. Each part of a look is now named in the stall table, so the next such line says which.
 */
let world: F093World
afterEach(() => world.dispose())

const partsOf = (work: MainThreadWork): string[] =>
  work
    .take()
    .map((row) => row.what)
    .filter((what) => what.startsWith('look '))
    .sort()

it('names the attach, the record and its instructions read, each where it runs', async () => {
  world = new F093World()
  const work = new MainThreadWork()
  const host = world.buildHost(true, { mainThreadWork: work })
  const sessionId = await world.open(host, 'claude', 'organiser')
  work.take()

  await host.look(sessionId, world.window, false)
  expect(partsOf(work)).toEqual(['look attach', 'look disclosure'])

  await host.look(sessionId, new RecordingSink('webContents:2'), false)
  expect(partsOf(work)).toEqual(['look instructions', 'look record'])
})
