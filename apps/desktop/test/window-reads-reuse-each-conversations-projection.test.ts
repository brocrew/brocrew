import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { WindowReadEngine } from '../src/main/db/window-read-engine'
import type { WindowReadQuery, WindowReadResult } from '../src/main/database/window-read-protocol'
import {
  windowWriterSampler,
  type WindowWriterStamp,
} from '../src/main/database/window-writer-stamp'
import {
  aFilesWorkspace,
  aGivenTaskTold,
  aNewHolder,
  giveAnother,
} from './helpers/a-given-task-told'
import { canonicalWindowFacts } from './helpers/canonical-window-facts'

/**
 * The listing, routes and incidents reads keep each conversation's projection while no write has
 * touched what it was read from (card 1360). Asked as the host asks, with the token and what moved
 * since the last of them, each answers what a cold read does.
 */
afterEach(() => vi.restoreAllMocks())

type Kind = 'listing' | 'routes' | 'incidents'
const KINDS: readonly Kind[] = ['listing', 'routes', 'incidents']
const FACET = { listing: 'listed', routes: 'pieces', incidents: 'incident' } as const

/** What an answer says, without the opaque handles each engine gives its own. */
function facts(result: WindowReadResult) {
  if (result.kind !== 'listing') return canonicalWindowFacts(result)
  const { cacheToken, ...rest } = result
  expect(cacheToken).toEqual(expect.any(String))
  return rest
}

/** One window reader, asked as the host asks: under the last token, with what moved since. */
function aWindow() {
  const f = aFilesWorkspace()
  const given = aGivenTaskTold(f)
  const root = (id: string) => f.store.rootOf(id)!.piece
  const sample = windowWriterSampler(f.db, () => true)
  const engine = new WindowReadEngine(f.file)
  onTestFinished(() => engine.close())
  let kept: { stamp: WindowWriterStamp; token: string } | undefined
  const append = (id: string, event: object) =>
    f.store.append(id, f.store.nextOrdinal(id), event as never, 5)
  return {
    f,
    given,
    root,
    append,
    read(kind: Kind) {
      const before = sample({ kind })!
      const changed = kept && sample.changedOwners!(kept.stamp, before)
      const touched = kept && sample.touchedOwners!(kept.stamp, before)
      const query: WindowReadQuery =
        kept === undefined || changed == null
          ? { kind }
          : {
              kind,
              reuse: {
                token: kept.token,
                changed: [...changed],
                ...(touched == null ? {} : { touched: [...touched] }),
              },
            }
      const result = engine.read(query)
      const token =
        result.kind === 'incidents'
          ? result.routing.cacheToken
          : (result as { cacheToken?: string }).cacheToken
      kept = { stamp: before, token: token! }
      return facts(result)
    },
    cold(kind: Kind) {
      const fresh = new WindowReadEngine(f.file)
      try {
        return facts(fresh.read({ kind }))
      } finally {
        fresh.close()
      }
    },
    /** What the reader keeps for each conversation, for reads of `kind`. */
    kept(kind: Kind): Map<string, unknown> {
      const readings = (engine as unknown as { readings: Map<string, Record<string, unknown>> })
        .readings
      return new Map(
        [...readings]
          .filter(([, one]) => one[FACET[kind]] !== undefined)
          .map(([owner, one]) => [owner, one[FACET[kind]]]),
      )
    },
  }
}
type Window = ReturnType<typeof aWindow>

const WRITES: readonly (readonly [string, (w: Window) => void])[] = [
  [
    'the piece that names its holder is retitled',
    (w) =>
      w.append(w.given.holder, {
        type: 'work_retitled',
        piece: w.given.id,
        title: 'Fictional new name',
        by: w.given.giver,
      }),
  ],
  [
    'the holder, named by its giver, is renamed',
    (w) =>
      w.append(w.given.holder, {
        type: 'work_retitled',
        piece: w.root(w.given.holder),
        title: 'Fictional renamed conversation',
        by: null,
      }),
  ],
  [
    'a work row is retitled',
    (w) => w.f.db.prepare(`UPDATE work SET title = 'Renamed' WHERE id = ?`).run(w.given.id),
  ],
  [
    'work is given to its holder',
    (w) => giveAnother(w.f, w.given.giver, w.given.holder, w.given.parent, 'fictional-given-again'),
  ],
  [
    'work is given to a new conversation',
    (w) => {
      const { holder, parent } = aNewHolder(w.f, 'fictional-new-holder')
      giveAnother(w.f, w.given.giver, holder, parent, 'fictional-given-new')
    },
  ],
  [
    'the given piece is closed',
    (w) => w.append(w.given.holder, { type: 'work_closed', piece: w.given.id, by: w.given.giver }),
  ],
  [
    'the holder’s root status changes',
    (w) =>
      w.append(w.given.holder, {
        type: 'work_status_set',
        piece: w.root(w.given.holder),
        line: 'Fictional status',
        by: w.given.holder,
      }),
  ],
  [
    'the giver’s root status changes',
    (w) =>
      w.append(w.given.giver, {
        type: 'work_status_set',
        piece: w.root(w.given.giver),
        line: 'Fictional giver status',
        by: w.given.giver,
      }),
  ],
  [
    'the holder is reopened',
    (w) => {
      w.append(w.given.holder, { type: 'work_restarted', pieces: [w.given.id] })
      w.append(w.given.holder, { type: 'reopened' })
    },
  ],
]

it.each(KINDS)(
  'a %s read with nothing moved keeps every projection and answers as cold',
  (kind) => {
    const w = aWindow()
    w.read(kind)
    const made = w.kept(kind)
    expect(made.size).toBeGreaterThan(1)
    expect(w.read(kind)).toEqual(w.cold(kind))
    const again = w.kept(kind)
    for (const [owner, one] of made) expect(again.get(owner)).toBe(one)
  },
)

it.each(KINDS.flatMap((kind) => WRITES.map(([what, write]) => [kind, what, write] as const)))(
  'a %s read after %s answers as a cold read',
  (kind, what, write) => {
    const w = aWindow()
    w.read(kind)
    const made = w.kept(kind)
    write(w)
    expect(w.read(kind)).toEqual(w.cold(kind))
    // What the write touched is made again; what it did not is kept. A new conversation's row is
    // one the writer cannot place, so every projection is made again.
    const again = w.kept(kind)
    expect([...made].some(([owner, one]) => again.get(owner) !== one)).toBe(true)
    const placed = !what.includes('a new conversation')
    expect([...made].some(([owner, one]) => again.get(owner) === one)).toBe(placed)
  },
)

it('reads of each kind in turn, with writes between, each answer as a cold read', () => {
  const w = aWindow()
  for (const kind of KINDS) w.read(kind)
  WRITES.forEach(([, write], at) => {
    write(w)
    const kind = KINDS[at % KINDS.length]!
    expect(w.read(kind)).toEqual(w.cold(kind))
    // The next kind judges what this one kept with what moved since it.
    const next = KINDS[(at + 1) % KINDS.length]!
    expect(w.read(next)).toEqual(w.cold(next))
  })
})

it.each(['listing', 'routes'] as const)(
  'a %s read answers a projection with a row it could not read, but does not keep it',
  (kind) => {
    const w = aWindow()
    const ordinal = w.f.store.nextOrdinal(w.given.holder)
    w.append(w.given.holder, {
      type: 'work_status_set',
      piece: w.given.id,
      line: 'Fictional line',
      by: w.given.holder,
    })
    w.f.db
      .prepare(`UPDATE events SET payload = '{' WHERE session_id = ? AND ordinal = ?`)
      .run(w.given.holder, ordinal)
    expect(w.read(kind)).toEqual(w.cold(kind))
    expect(w.kept(kind).size).toBeGreaterThan(0)
    expect(w.kept(kind).has(w.given.holder)).toBe(false)
    // Nothing is written, yet the next read reads that conversation again rather than keeping
    // the short answer.
    expect(w.read(kind)).toEqual(w.cold(kind))
    expect(w.kept(kind).has(w.given.holder)).toBe(false)
  },
)
