import type { IpcMainInvokeEvent } from 'electron'
import { serialize } from 'node:v8'
import { describe, expect, it } from 'vitest'
import { LISTING_POSTED_KIND, type ListingPosting } from '../src/shared/answer-repeats'
import type { ClientSessionApi } from '../src/shared/client-session-api'
import type { ListingAnswer, PublishedListing } from '../src/shared/listing-published'
import { RUNTIME_COMMAND_CHANNEL } from '../src/shared/runtime-ipc'
import { registerRuntimeIpc } from '../src/main/runtime/ipc'
import type { RuntimeEventSink, RuntimeHost } from '../src/main/runtime/runtime-host'
import { takingTheListingAsPosted } from '../src/renderer/src/client-provider/listing-taken-posted'

/**
 * 1516 · Main posts a window's listing as the rows it did not post that window last time, and the
 * window puts its own rows back: what the window reads is, every time, the listing main read.
 */

type Row = PublishedListing['resumable'][number]

const row = (n: number, round = 0): Row =>
  ({
    sessionId: `sess_${n}`,
    profileId: 'default',
    provider: 'claude',
    cwd: `/fictional/${n}`,
    updatedAt: 1_000 + n,
    title: `Conversation ${n}`,
    state: { status: round % 2 === 0 ? 'idle' : 'working', told: [`round ${round}`] },
    work: { pieces: [{ label: `W${n}.1`, title: `Piece of ${n}` }] },
  }) as unknown as Row

const listing = (rows: Row[], seq: number, unresumable: Row[] = []): PublishedListing =>
  ({
    resumable: rows,
    unresumable,
    published: { epoch: 'fictional-epoch', seq, covers: { population: 'listing', complete: true } },
    readAsOf: seq,
  }) as unknown as PublishedListing

const many = (count: number, round = 0) => Array.from({ length: count }, (_, n) => row(n, round))

/** Main's command handler, asked by one window whose listing reads answer `reads` in turn. */
function aWindowOf(reads: ListingAnswer[], held = false) {
  const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>()
  let next = 0
  /** With `held`, each read waits until the test answers it with the listing it names. */
  const waiting: ((listing: ListingAnswer) => void)[] = []
  const host = {
    closing: false,
    listConversations: () =>
      held
        ? new Promise<ListingAnswer>((done) => waiting.push((one) => done(structuredClone(one))))
        : Promise.resolve(structuredClone(reads[next++]!)),
  } as unknown as RuntimeHost
  registerRuntimeIpc({
    ipc: { handle: (channel, listener) => void handlers.set(channel, listener) },
    host,
    sinkFor: () => ({}) as RuntimeEventSink,
  })
  const handler = handlers.get(RUNTIME_COMMAND_CHANNEL)!
  const window = { id: 3 }
  const posted: ListingPosting[] = []
  const ask = async (restart?: true): Promise<ListingPosting> => {
    const posting = (await handler({ sender: window } as unknown as IpcMainInvokeEvent, {
      kind: LISTING_POSTED_KIND,
      ...(restart === undefined ? {} : { restart }),
    })) as ListingPosting
    posted.push(posting)
    return posting
  }
  const page = () =>
    takingTheListingAsPosted(
      () =>
        ({
          listConversationsPosted: ask,
          listConversations: () => Promise.reject(new Error('asked whole')),
        }) as unknown as ClientSessionApi,
    )
  /** Until `count` reads are waiting for their answer. */
  const asked = async (count: number) => {
    while (waiting.length < count) await new Promise((done) => setTimeout(done, 0))
  }
  return { page, posted, waiting, asked }
}

describe('the window list is the same when main sends it as changed rows', () => {
  it('reads every listing whole, while main posts only the rows that moved', async () => {
    const rounds: ListingAnswer[] = [
      listing(many(400), 1),
      listing(many(400), 2), // the same rows, read again as new objects
      listing([row(0, 1), ...many(400).slice(1)], 3), // one row changed
      listing([row(900), ...many(400).slice(2)], 4), // one new at the top, one gone
      listing([...many(400).slice(2)].reverse(), 5), // the same rows in another order
      {
        refused: 'Fictional: the listing could not be read.',
        published: { epoch: 'fictional-epoch', seq: 6 },
      } as unknown as ListingAnswer,
      listing(many(400, 2), 7, [row(950)]), // every row changed, and one that cannot resume
      listing(many(400, 2), 8, [row(950)]),
    ]
    const { page, posted } = aWindowOf(rounds)
    const sessions = page()()
    for (const expected of rounds) expect(await sessions.listConversations()).toEqual(expected)

    const rowsPosted = posted.map((one) => {
      const answer = one.answer as Partial<PublishedListing>
      return (answer.resumable?.length ?? 0) + (answer.unresumable?.length ?? 0)
    })
    expect(rowsPosted).toEqual([400, 0, 1, 1, 0, 0, 401, 0])
    // Plain numbers, which contextBridge passes as they are, where the worker posts a typed array.
    expect(posted[1]!.repeats!.every((one) => Array.isArray(one.runs))).toBe(true)
    // What crosses to the window is a small part of the whole once rows repeat.
    expect(serialize(posted[1]).length).toBeLessThan(serialize(rounds[1]).length / 20)
  })

  it('starts again whole when a reloaded page holds nothing to put back', async () => {
    const rounds = [
      listing(many(50), 1),
      listing(many(50), 2),
      listing(many(50, 1), 3),
      listing([row(7, 3), ...many(50, 1).slice(1)], 4),
    ]
    const { page, posted } = aWindowOf(rounds)
    expect(await page()().listConversations()).toEqual(rounds[0])
    // A new page has its own end, empty, while main still holds what it posted the old one: the
    // posting it cannot put back is asked again whole, which reads the listing again.
    const reloaded = page()()
    expect(await reloaded.listConversations()).toEqual(rounds[2])
    expect(await reloaded.listConversations()).toEqual(rounds[3])
    expect(posted.map((one) => one.repeats !== undefined)).toEqual([false, true, false, true])
  })

  it('puts back two asks out at once in the order main posted them', async () => {
    const rounds = [
      listing(many(30), 1),
      listing([row(1, 1), ...many(30).slice(1)], 2),
      listing(many(30, 2), 3),
    ]
    const { page, waiting, asked } = aWindowOf(rounds, true)
    const sessions = page()()
    const first = sessions.listConversations()
    await asked(1)
    waiting.shift()!(rounds[0]!)
    expect(await first).toEqual(rounds[0])
    const one = sessions.listConversations()
    const two = sessions.listConversations()
    await asked(2)
    // The later ask's read finishes first, so main posts it first, against the listing before.
    const [forOne, forTwo] = [waiting.shift()!, waiting.shift()!]
    forTwo(rounds[1]!)
    forOne(rounds[2]!)
    expect(await two).toEqual(rounds[1])
    expect(await one).toEqual(rounds[2])
  })
})
