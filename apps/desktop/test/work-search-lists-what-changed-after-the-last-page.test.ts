import { join } from 'node:path'
import { expect, it } from 'vitest'
import { WorkSearchEngine } from '../src/main/db/work-search-engine'
import { pastWorkSearchParts } from '../src/shared/past-work-search'
import type { WorkSearchPage, WorkSearchQuery } from '../src/shared/work-search'
import { WORK_SEARCH_WORDS, workSearchInWords } from '../src/shared/work-search-words'
import { world } from './profile-past-work-search-fixtures'

/**
 * Work search pages by last activity. A conversation that changes while the caller pages moves
 * above where the search began, so one last page lists what changed and nothing is skipped.
 */
const day = (date: string) => Date.parse(`${date}T12:00:00.000Z`)

function placedWorld() {
  const w = world()
  const place = (id: string, active: number, created = active) =>
    w.db
      .prepare('UPDATE provider_session SET created_at = ?, updated_at = ? WHERE id = ?')
      .run(created, active, id)
  w.create('fictional-caller')
  w.create('fictional-giver')
  place('fictional-caller', 1)
  place('fictional-giver', 2)
  /** A conversation that matches by the name of its folder. */
  const inFolder = (
    id: string,
    active: number,
    created = active,
    profileId = 'fictional-reader',
  ) => {
    w.store.create({
      id,
      provider: 'codex',
      profileId,
      cwd: join(w.directory, `Mossowl ${id}`),
      approvalMode: 'ask',
    })
    place(id, active, created)
  }
  /** A conversation that matches by its title. */
  const titled = (id: string, active: number) => {
    w.create(id)
    w.give(id, 'fictional-giver', `Mossowl ${id}`, 'Fictional brief', active)
    place(id, active)
    place('fictional-giver', 2)
  }
  return { w, place, inFolder, titled }
}

function pages(file: string, query: WorkSearchQuery, between: (page: number) => void = () => {}) {
  const engine = new WorkSearchEngine(file, () => 1)
  try {
    const read: WorkSearchPage[] = []
    let cursor: string | undefined
    for (let n = 0; n < 30; n++) {
      const got = engine.read('fictional-caller', {
        ...query,
        ...(cursor === undefined ? {} : { cursor }),
      })
      if (!got.ok) throw new Error(got.reason)
      read.push(got.page)
      if (got.page.next_cursor === null) return read
      cursor = got.page.next_cursor
      between(n)
    }
    throw new Error('the search never ended')
  } finally {
    engine.close()
  }
}

const found = (read: readonly WorkSearchPage[]) =>
  read.flatMap((page) => page.hits.map((hit) => hit.conversation))

it('keeps the most recently active conversation first, and adds no page when nothing changed', () => {
  const { w, inFolder } = placedWorld()
  inFolder('fictional-old-but-busy', 9_000, 1_000)
  inFolder('fictional-new-and-quiet', 2_000, 2_000)
  for (const limit of [20, 1]) {
    const read = pages(w.file, { words: 'mossowl', limit })
    expect(found(read)).toEqual(['fictional-old-but-busy', 'fictional-new-and-quiet'])
    expect(read.some((page) => page.changed_while_paging === true)).toBe(false)
    expect(read.at(-1)!.complete).toBe(true)
  }
})

it('lists title and folder matches that changed while paging on a last page that says so', () => {
  const { w, place, inFolder, titled } = placedWorld()
  titled('fictional-oldest', 1_000)
  inFolder('fictional-folder', 2_000)
  titled('fictional-newest', 3_000)
  const read = pages(w.file, { words: 'mossowl', limit: 1 }, (page) => {
    if (page !== 0) return
    place('fictional-oldest', 10_000)
    place('fictional-folder', 11_000)
  })
  const last = read.filter((page) => page.changed_while_paging === true)
  expect(found(last)).toEqual(expect.arrayContaining(['fictional-folder', 'fictional-oldest']))
  expect([...new Set(found(read))].sort()).toEqual([
    'fictional-folder',
    'fictional-newest',
    'fictional-oldest',
  ])
  expect(workSearchInWords(last[0]!)).toContain(WORK_SEARCH_WORDS.changedWhilePaging)
  expect(workSearchInWords(read[0]!)).not.toContain(WORK_SEARCH_WORDS.changedWhilePaging)
  expect(read.slice(0, -1).every((page) => !page.complete)).toBe(true)
  expect(read.at(-1)!.complete).toBe(true)
})

it('ends although a conversation keeps changing on every page', () => {
  const { w, place, inFolder } = placedWorld()
  for (let n = 1; n <= 4; n++) inFolder(`fictional-${String(n)}`, n * 1_000)
  let clock = 20_000
  const read = pages(w.file, { words: 'mossowl', limit: 1 }, () => {
    place('fictional-1', clock++, 1_000)
    place('fictional-4', clock++, 4_000)
  })
  expect([...new Set(found(read))].sort()).toEqual(
    [1, 2, 3, 4].map((n) => `fictional-${String(n)}`),
  )
  expect(read.at(-1)!.complete).toBe(true)
})

it('skips no profile in the grouped view when a shown profile changes between profile pages', () => {
  const { w, place, inFolder } = placedWorld()
  const profiles = Array.from({ length: 8 }, (_, n) => `fictional-profile-${String(n)}`)
  profiles.forEach((profile, n) => inFolder(`fictional-in-${profile}`, (n + 1) * 1_000, 1, profile))
  const read = pages(w.file, { words: 'mossowl', grouped: true, limit: 20 }, (page) => {
    if (page === 0) place(`fictional-in-${profiles[7]!}`, 50_000, 1)
  })
  const groups = read.map((page) => page.grouped!.groups.map((group) => group.profile))
  expect(groups[0]).toEqual(profiles.slice(2).reverse())
  expect(groups[1]).toEqual(profiles.slice(0, 2).reverse())
  expect(groups.slice(2)).toEqual([[profiles[7]]])
  expect(read.at(-1)).toMatchObject({ changed_while_paging: true, complete: true })
})

it('lists a conversation that changed during a grouped search of a single profile page', () => {
  const { w, place, inFolder } = placedWorld()
  const profiles = Array.from({ length: 7 }, (_, n) => `fictional-profile-${String(n)}`)
  profiles.forEach((profile, n) => inFolder(`fictional-in-${profile}`, (n + 1) * 1_000, 1, profile))
  const read = pages(w.file, { words: 'mossowl', grouped: true, limit: 20 }, (page) => {
    if (page === 0) place(`fictional-in-${profiles[0]!}`, 50_000, 1)
  })
  expect(
    [...new Set(read.flatMap((page) => page.grouped!.groups.map((group) => group.profile)))].sort(),
  ).toEqual(profiles)
})

it('the date filters still read when a conversation was last active', () => {
  const { w, inFolder } = placedWorld()
  inFolder('fictional-old-but-busy', day('2026-03-10'), day('2026-01-10'))
  inFolder('fictional-quiet', day('2026-02-10'))
  const read = pages(w.file, { words: 'mossowl', limit: 20, from: '2026-03-01' })
  expect(found(read)).toEqual(['fictional-old-but-busy'])
})

it('past-work search says when its work matches changed while paging', () => {
  const said = pastWorkSearchParts(
    {
      ok: true,
      hits: [],
      complete: true,
      next_cursor: null,
      work_changed_while_paging: true,
    },
    true,
  )
  expect(JSON.stringify(said)).toContain(WORK_SEARCH_WORDS.changedWhilePaging)
})
