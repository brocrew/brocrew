import { describe, expect, it } from 'vitest'
import { MainThreadWork } from '../src/main/stall-watch'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * A stall line names the work the main thread did in it. The listing's build of a state for each
 * conversation is named there with how many conversations it was done for and how many conversations
 * have a successor, which is what makes it slow when it is.
 */

describe('the listing’s state build in a stall line', () => {
  const world = hostsOverAScratchDatabase('brobot2-listing-timer-')

  it('is named once for each conversation, with the number replaced', () => {
    const work = new MainThreadWork()
    const host = world.host({ mainThreadWork: work })
    for (const id of ['fictional-1', 'fictional-2', 'fictional-3']) {
      world.store.create({
        id,
        provider: 'codex',
        cwd: world.dir,
        approvalMode: 'ask',
        profileId: 'p',
      })
    }
    world.db
      .prepare('UPDATE provider_session SET external_ref = ? WHERE id <> ?')
      .run(
        JSON.stringify({ provider: 'codex', sessionId: 'thread', cwd: world.dir, rotation: 0 }),
        'fictional-3',
      )
    const replacedBy = (host as unknown as { replacedBy: Map<string, string> }).replacedBy
    replacedBy.set('fictional-1', 'fictional-2')
    work.take()

    expect(host.resumableSessions()).toHaveLength(2)
    const timed = work.take().filter(({ what }) => what.startsWith('runtime listing states'))

    expect(timed).toEqual([
      {
        what: 'runtime listing states, 1 replaced',
        count: 3,
        ms: expect.any(Number),
        longest: expect.any(Number),
      },
    ])
  })
})
