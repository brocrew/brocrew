import { describe, expect, it, vi } from 'vitest'
import { MainThreadWork } from '../src/main/stall-watch'
import type { WindowRoutingReads } from '../src/main/db/window-routing-reads'
import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'

/**
 * Callers that join one worker answer are given one listing build, and a different answer, a moved
 * listing or no answer builds again. A read that overlaps a write forgets its build once it is
 * composed, so without this each caller built the same listing over the same answer.
 */

describe('the listing built over a worker answer', () => {
  const world = hostsOverAScratchDatabase('brobot2-listing-shared-')

  function aHost() {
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
    const inner = host as unknown as {
      windowRoutingReads: WindowRoutingReads
      listingKept: unknown
      moveTheListing(): void
    }
    const answering = vi.spyOn(inner.windowRoutingReads, 'answer')
    /** Each build says its state for each of the three conversations. */
    const builds = (): number =>
      work
        .take()
        .filter(({ what }) => what.startsWith('runtime listing states'))
        .reduce((total, { count }) => total + count, 0) / 3
    const forgetIt = (): void => {
      inner.listingKept = undefined
    }
    work.take()
    return { host, answering, builds, forgetIt, move: () => inner.moveTheListing() }
  }

  it('is built once for every caller of one answer, though each forgets it after', () => {
    const { host, answering, builds, forgetIt } = aHost()
    const answer = {} as ReturnType<WindowRoutingReads['answer']>
    answering.mockReturnValue(answer)
    host.resumableSessions()
    forgetIt()
    host.unresumableSessions()
    forgetIt()
    host.resumableSessions()
    expect(builds()).toBe(1)
  })

  it('is built again for another answer, for a listing that moved, and for no answer', () => {
    const { host, answering, builds, forgetIt, move } = aHost()
    const first = {} as ReturnType<WindowRoutingReads['answer']>
    const second = {} as ReturnType<WindowRoutingReads['answer']>
    answering.mockReturnValue(first)
    host.resumableSessions()
    forgetIt()
    answering.mockReturnValue(second)
    host.resumableSessions()
    expect(builds()).toBe(2)

    forgetIt()
    move()
    host.resumableSessions()
    expect(builds()).toBe(1)

    answering.mockReturnValue(undefined)
    forgetIt()
    host.resumableSessions()
    forgetIt()
    host.resumableSessions()
    expect(builds()).toBe(2)
  })
})
