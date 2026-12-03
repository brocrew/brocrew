import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { archivedInMemory } from '../src/main/archived-file'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import {
  acceptedGive as accepted,
  aServiceWorld,
  callAs,
  type AServiceWorld,
} from './helpers/a-service-world'

/**
 * A service a person archived with work still queued stays as they left it: its queue waits, and
 * goes on once the service is out of the archive again, whether the person restored or reopened
 * it, or new work brought it back. Fictional agents only; no provider runs.
 */

const QUEUED_BRIEF = 'send the fictional reminder'

describe('a service archived with work still queued', () => {
  let world: AServiceWorld
  beforeEach(() => {
    world = aServiceWorld()
  })
  afterEach(async () => {
    await world.cleanUp()
  })

  /** A service on one piece, waiting for an approval, with a second piece queued behind it. */
  async function anArchivedServiceWithAQueue() {
    world.anAgent('browser-driver')
    world.anAgent('caller', 'nothing kept')
    const archived = archivedInMemory()
    const host = world.aHost({ archived })
    const caller = await world.aPersonOpens(host, 'caller')
    const busy = accepted(await world.gives(host, caller, 'browser-driver', { title: 'Busy' }))
    const service = busy.owner
    await until(() => world.ledger(service).some((row) => row.type === 'permission_request'))
    const queued = accepted(
      await world.gives(host, caller, 'browser-driver', {
        title: 'Reminder',
        brief: QUEUED_BRIEF,
      }),
    )
    expect(stateOf(service, queued.piece)).toBe('waiting')
    expect(await host.archiveConversation(service)).toMatchObject({ done: true })
    await settle()
    const before = {
      starts: world.startedAs.filter((as) => as === 'browser-driver').length,
      resumes: world.resumesAsked,
    }
    return { host, archived, caller, service, busy, queued, before }
  }

  const stateOf = (service: string, piece: string) =>
    world.store.piecesOwnedBy(service).find((one) => one.piece === piece)?.state

  function whatHappened(run: ARun, host: RuntimeHost = run.host) {
    return {
      queuedPiece: stateOf(run.service, run.queued.piece),
      queuedBriefReachedTheProvider: world.sent.some((turn) => turn.words.includes(QUEUED_BRIEF)),
      providerLivesStartedSinceTheArchive:
        world.startedAs.filter((as) => as === 'browser-driver').length -
        run.before.starts +
        (world.resumesAsked - run.before.resumes),
      serviceIsRunning: (host as unknown as { runsNow(id: string): boolean }).runsNow(run.service),
      serviceIsArchived: run.archived.has(run.service),
    }
  }

  type ARun = Awaited<ReturnType<typeof anArchivedServiceWithAQueue>>

  async function withdrawTheBusyPiece(run: ARun) {
    const withdrawn = await callAs(run.host, run.caller, 'withdraw_task', {
      piece: run.busy.label,
    })
    expect(withdrawn.structured).toMatchObject({ outcome: 'ok' })
  }

  const ON_ITS_QUEUED_PIECE = {
    queuedPiece: 'working',
    queuedBriefReachedTheProvider: true,
    providerLivesStartedSinceTheArchive: 1,
    serviceIsRunning: true,
    serviceIsArchived: false,
  }

  const LEFT_AS_ARCHIVED = {
    queuedPiece: 'waiting',
    queuedBriefReachedTheProvider: false,
    providerLivesStartedSinceTheArchive: 0,
    serviceIsRunning: false,
    serviceIsArchived: true,
  }

  it('with nothing else happening, stays stopped and archived', async () => {
    const run = await anArchivedServiceWithAQueue()
    await settle()
    expect(whatHappened(run)).toEqual(LEFT_AS_ARCHIVED)
  })

  it('stays stopped and archived across an app restart', async () => {
    const run = await anArchivedServiceWithAQueue()
    await run.host.closeAll()
    const again = world.aHost({ archived: run.archived })
    await settle()
    expect(whatHappened(run, again)).toEqual(LEFT_AS_ARCHIVED)
  })

  it('is not started when its giver withdraws the piece it was on', async () => {
    const run = await anArchivedServiceWithAQueue()
    await withdrawTheBusyPiece(run)
    await settle()
    expect(whatHappened(run)).toEqual(LEFT_AS_ARCHIVED)
  })

  it('is not started when the person closes the piece it was on', async () => {
    const run = await anArchivedServiceWithAQueue()
    expect(await run.host.closeForAPerson(run.busy.piece, world.window)).toMatchObject({ ok: true })
    await settle()
    expect(whatHappened(run)).toEqual(LEFT_AS_ARCHIVED)
  })

  it('stays stopped and archived across a restart once that piece was withdrawn', async () => {
    const run = await anArchivedServiceWithAQueue()
    await withdrawTheBusyPiece(run)
    await settle()
    await run.host.closeAll()
    const again = world.aHost({ archived: run.archived })
    await settle()
    expect(whatHappened(run, again)).toEqual(LEFT_AS_ARCHIVED)
  })

  it('hands over its queued piece once the person restores it', async () => {
    const run = await anArchivedServiceWithAQueue()
    await withdrawTheBusyPiece(run)
    await settle()
    expect(whatHappened(run)).toEqual(LEFT_AS_ARCHIVED)

    expect(run.host.restoreConversation(run.service)).toMatchObject({ done: true })

    await until(() => whatHappened(run).queuedBriefReachedTheProvider)
    expect(whatHappened(run)).toEqual(ON_ITS_QUEUED_PIECE)
  })

  it('hands over its queued piece once the person reopens it', async () => {
    const run = await anArchivedServiceWithAQueue()
    await withdrawTheBusyPiece(run)
    await settle()
    expect(whatHappened(run)).toEqual(LEFT_AS_ARCHIVED)

    await run.host.reopenForAPerson(run.service, world.window, null)

    await until(() => whatHappened(run).queuedBriefReachedTheProvider)
    expect(whatHappened(run)).toEqual(ON_ITS_QUEUED_PIECE)
  })

  it('is brought back by new work, and takes its older queued piece first', async () => {
    const run = await anArchivedServiceWithAQueue()
    await withdrawTheBusyPiece(run)
    await settle()
    expect(whatHappened(run)).toEqual(LEFT_AS_ARCHIVED)

    const newer = accepted(
      await world.gives(run.host, run.caller, 'browser-driver', {
        title: 'Newer',
        brief: 'file the fictional receipt',
      }),
    )

    expect(newer.owner).toBe(run.service)
    await until(() => whatHappened(run).queuedBriefReachedTheProvider)
    expect(whatHappened(run)).toEqual(ON_ITS_QUEUED_PIECE)
    expect(stateOf(run.service, newer.piece)).toBe('waiting')
  })
})

/** Long enough for a queue that is going to move to have moved: every provider here is a double. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 1_000))

async function until(holds: () => boolean): Promise<void> {
  for (let turn = 0; turn < 500; turn += 1) {
    if (holds()) return
    await new Promise<void>((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('the fictional service never got there')
}
