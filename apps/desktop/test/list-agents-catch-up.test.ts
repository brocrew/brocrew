import { describe, expect, it } from 'vitest'
import {
  CONVERSATIONS_LISTED,
  conversationDirectoryPage,
  readDirectoryCursor,
  type DirectoryPageInput,
} from '../src/main/runtime/agent-directory'

type Row = { sessionId: string; updatedAt: number; seen: boolean }
type Reads = Parameters<typeof conversationDirectoryPage>[2]

/** The catalogue as the directory reads it: newest first, a page after a position, by time and id. */
function aCatalogue(rows: Row[], now = 10_000) {
  const reads = {
    store: {
      recordedPage: ({
        from,
        to,
        after,
        notBelow,
        limit,
      }: {
        from: number
        to: number
        after: { at: number; id: string } | null
        notBelow?: { at: number; id: string } | null
        limit: number
      }) =>
        rows
          .filter((row) => row.updatedAt >= from && row.updatedAt <= to)
          .filter(
            (row) =>
              after === null ||
              row.updatedAt < after.at ||
              (row.updatedAt === after.at && row.sessionId < after.id),
          )
          .filter(
            (row) =>
              notBelow == null ||
              row.updatedAt > notBelow.at ||
              (row.updatedAt === notBelow.at && row.sessionId >= notBelow.id),
          )
          .sort((a, b) => b.updatedAt - a.updatedAt || (a.sessionId < b.sessionId ? 1 : -1))
          .slice(0, limit),
      recordedOne: () => null,
    },
    slots: [],
    now,
    visible: (row: Row) => row.seen,
    archivedAt: () => null,
    card: (id: string) => ({ agent: id }),
  }
  return reads as unknown as Reads
}

/** Every page of a listing, followed through `next`, as the tool does. */
function pagesOf(
  reads: Reads,
  first: DirectoryPageInput,
  between: (page: number) => void = () => undefined,
) {
  const pages: { ids: string[]; marked: string[]; notListed: number | null; next?: string }[] = []
  let input = first
  for (let turn = 0; turn < 12; turn++) {
    const page = conversationDirectoryPage(input, false, reads)
    pages.push({
      notListed: page.notListed,
      ids: page.rows.map(({ card }) => card.agent),
      marked: page.rows.flatMap(({ card }) =>
        'newlyActive' in card && card.newlyActive ? [card.agent] : [],
      ),
      ...(page.next === undefined ? {} : { next: page.next }),
    })
    if (page.next === undefined) break
    between(turn)
    const after = readDirectoryCursor(page.next, first, false)
    input = { ...first, after: after! }
  }
  return pages
}

describe('listing again what became active, from a catalogue of many rows', () => {
  const position = { at: 700, id: 'p', since: 800 }

  it('gets past a scan whose rows are all filtered out to the matching rows behind them', () => {
    const hidden: Row[] = Array.from({ length: 4 * CONVERSATIONS_LISTED + 50 }, (_, i) => ({
      sessionId: `hidden${String(i)}`,
      updatedAt: 1_000 + i,
      seen: false,
    }))
    const rows: Row[] = [
      ...hidden,
      { sessionId: 'behind-them', updatedAt: 900, seen: true },
      { sessionId: 'below-the-position', updatedAt: 100, seen: true },
    ]
    const pages = pagesOf(aCatalogue(rows), { after: position })
    expect(pages.at(-1)!.next).toBeUndefined()
    const listed = pages.flatMap((page) => page.ids)
    expect(listed.sort()).toEqual(['behind-them', 'below-the-position'])
  })

  it('looks once more at what became active while it was listing a long run of them', () => {
    const active: Row[] = Array.from({ length: CONVERSATIONS_LISTED + 10 }, (_, i) => ({
      sessionId: `active${String(i).padStart(2, '0')}`,
      updatedAt: 1_000 + i,
      seen: true,
    }))
    const rows: Row[] = [...active]
    const pages = pagesOf(aCatalogue(rows, 5_000), { after: position }, (turn) => {
      // After the first page, one that is still waiting becomes active, above where it got to.
      if (turn === 0) rows.find((row) => row.sessionId === 'active00')!.updatedAt = 6_000
    })
    const listed = pages.flatMap((page) => page.ids)
    expect(listed).toContain('active00')
    expect(pages.every((page) => page.ids.length <= CONVERSATIONS_LISTED)).toBe(true)
    expect(pages.at(-1)!.next).toBeUndefined()
    // While it has more to look at it never says there is nothing more.
    for (const page of pages) if (page.next !== undefined) expect(page.notListed).not.toBe(0)
  })

  it('still finds one that became active in the very millisecond of the newest it took', () => {
    const active: Row[] = Array.from({ length: CONVERSATIONS_LISTED + 10 }, (_, i) => ({
      sessionId: `active${String(i).padStart(2, '0')}`,
      updatedAt: 1_000 + i,
      seen: true,
    }))
    const pages = pagesOf(aCatalogue(active, 1_059), { after: position }, (turn) => {
      if (turn === 0) active.find((row) => row.sessionId === 'active00')!.updatedAt = 1_059
    })
    expect(pages.flatMap((page) => page.ids)).toContain('active00')
    expect(pages.at(-1)!.next).toBeUndefined()
  })

  it('ends when more than a page share the very millisecond the listing began in', () => {
    const rows: Row[] = Array.from({ length: CONVERSATIONS_LISTED + 10 }, (_, i) => ({
      sessionId: `now${String(i).padStart(2, '0')}`,
      updatedAt: 1_000,
      seen: true,
    }))
    const pages = pagesOf(aCatalogue(rows, 1_000), { after: position })
    expect(pages.at(-1)!.next).toBeUndefined()
    expect(pages.length).toBeLessThan(8)
    expect(new Set(pages.flatMap((page) => page.ids))).toEqual(
      new Set(rows.map((row) => row.sessionId)),
    )
  })

  it('ends even when the activity is stamped ahead of the clock it is read by', () => {
    const rows: Row[] = Array.from({ length: CONVERSATIONS_LISTED + 10 }, (_, i) => ({
      sessionId: `ahead${String(i).padStart(2, '0')}`,
      updatedAt: 6_000 + i,
      seen: true,
    }))
    const pages = pagesOf(aCatalogue(rows, 5_000), { after: position })
    expect(pages.at(-1)!.next).toBeUndefined()
    expect(pages.length).toBeLessThan(6)
    for (const page of pages) if (page.next !== undefined) expect(page.notListed).not.toBe(0)
    const listed = new Set(pages.flatMap((page) => page.ids))
    expect([...listed].sort()).toEqual(rows.map((row) => row.sessionId).sort())
  })

  it('ends when more than a scan of conversations were updated in the same millisecond', () => {
    const rows: Row[] = Array.from({ length: 4 * CONVERSATIONS_LISTED + 60 }, (_, i) => ({
      sessionId: `tie${String(i).padStart(3, '0')}`,
      updatedAt: 1_000,
      seen: true,
    }))
    const pages = pagesOf(aCatalogue(rows, 5_000), { after: position })
    expect(pages.at(-1)!.next).toBeUndefined()
    expect(pages.length).toBeLessThan(10)
    const listed = new Set(pages.flatMap((page) => page.ids))
    expect([...listed].sort()).toEqual(rows.map((row) => row.sessionId).sort())
  })

  it('does not list a conversation both as the next one on the list and as active again', () => {
    const rows: Row[] = [
      { sessionId: 'a', updatedAt: 800, seen: true },
      { sessionId: 'z', updatedAt: 700, seen: true },
    ]
    const page = conversationDirectoryPage(
      { after: { at: 800, id: 'b', since: 700 } },
      false,
      aCatalogue(rows),
    )
    expect(page.rows.map(({ card }) => card.agent)).toEqual(['a', 'z'])
  })
})
