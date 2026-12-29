import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ForestReading, ForestScope } from '../../src/shared/the-whole-forest'
import { deferred } from '../helpers/test-timing'
import { conv, forestDrawn, forestOf, readingOf } from './forest-fixture'
import { aConversationsGraph, theTeamGraph } from './graphs-of-the-screen'
import type { Mounted } from './harness'
import {
  changedInItsTurn,
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

/**
 * A reading of the Graph comes in pages. The first opening fills as they come; a refresh of a graph
 * that is shown whole takes its place only once it is whole too (card 2064).
 */
const ROOT = 'fictional-source'
type Page = Awaited<ReturnType<typeof runtime.forestNodes>>

/** A reading whose first page holds the root, and whose second page is `later`. */
const twoPages = (scope: ForestScope, later: string): ForestReading =>
  readingOf([conv(ROOT, null)], scope, {
    members: { total: 2, admitted: [ROOT, later] },
    unfolded: [later],
  })
const pageOf = (later: string): Page => ({
  nodes: forestOf([conv(later, ROOT)]).nodes,
  gone: [],
  readAt: 1,
})
const cards = (m: Mounted): string[] =>
  [...m.host.querySelectorAll<HTMLElement>('[data-kind="a-conversation"]')]
    .map((card) => card.dataset.cy!.slice('forest-row-'.length))
    .sort()

/** Every reading has two pages; the second one of the next reading waits until it is let go. */
function nextPageWaits(later: string) {
  const page = deferred<Page>()
  runtime.forestReading.mockImplementation(async (scope) => twoPages(scope, later))
  runtime.forestNodes.mockReset().mockImplementationOnce(() => page.promise)
  return page
}

describe.each([
  ['Team', theTeamGraph],
  ['a conversation', aConversationsGraph],
] as const)('the Graph of %s', (_name, open) => {
  async function shownWhole(): Promise<Mounted> {
    const page = nextPageWaits('first-helper')
    const m = await open()
    // The first opening shows each page as it comes.
    await expect.poll(() => cards(m)).toEqual([ROOT])
    page.resolve(pageOf('first-helper'))
    await expect.poll(() => cards(m)).toEqual([ROOT, 'first-helper'])
    return m
  }
  const asked = () => runtime.forestNodes.mock.calls.length

  it('keeps every card while a refresh comes in, and then shows it whole', async () => {
    const m = await shownWhole()
    const root = m.q(`forest-row-${ROOT}`)
    const page = nextPageWaits('second-helper')
    await changedInItsTurn({ what: 'work' })
    await expect.poll(asked).toBe(1)
    await forestDrawn()
    expect(cards(m)).toEqual([ROOT, 'first-helper'])

    page.resolve(pageOf('second-helper'))
    await expect.poll(() => cards(m)).toEqual([ROOT, 'second-helper'])
    expect(m.q(`forest-row-${ROOT}`)).toBe(root)
  })

  it(
    'keeps the graph when a page fails, and tries again by itself',
    { timeout: 20_000 },
    async () => {
      const m = await shownWhole()
      const page = nextPageWaits('second-helper')
      runtime.forestNodes.mockResolvedValue(pageOf('second-helper'))
      await changedInItsTurn({ what: 'work' })
      await expect.poll(asked).toBe(1)
      page.resolve({ ...pageOf('second-helper'), gone: ['second-helper'] })
      await forestDrawn()
      expect(m.all('forest-error')).toHaveLength(0)
      expect(cards(m)).toEqual([ROOT, 'first-helper'])

      await expect.poll(() => cards(m), { timeout: 9_000 }).toEqual([ROOT, 'second-helper'])
      expect(m.all('forest-drawn')).toHaveLength(1)
    },
  )

  it(
    'says so when a refresh fails again, keeps its cards, and reads again on Try again',
    { timeout: 20_000 },
    async () => {
      const m = await shownWhole()
      const top = () => m.q(`forest-row-${ROOT}`).getBoundingClientRect().top
      const before = top()
      const unavailable = new Error('The work ledger is unavailable')
      // Fails only once the clock is real again, so that the quiet second try has its wait on it.
      const first = deferred<ForestReading>()
      runtime.forestReading
        .mockReset()
        .mockImplementationOnce(() => first.promise)
        .mockRejectedValue(unavailable)
      await changedInItsTurn({ what: 'work' })
      await expect.poll(() => runtime.forestReading.mock.calls.length).toBe(1)
      first.reject(unavailable)
      const said = () =>
        m.all('forest-error').flatMap((one) => [...one.children].map((part) => part.textContent))
      await expect
        .poll(said, { timeout: 9_000 })
        .toEqual(['Could not finish reading the graph.', 'Try again'])
      expect(cards(m)).toEqual([ROOT, 'first-helper'])
      expect(top()).toBe(before)
      // An agent at work has it read again. That fails too, and it goes on saying so.
      const reads = runtime.forestReading.mock.calls.length
      await changedInItsTurn({ what: 'work' })
      await expect.poll(() => runtime.forestReading.mock.calls.length).toBeGreaterThan(reads)
      expect(said()).toHaveLength(2)

      const page = nextPageWaits('second-helper')
      m.q('forest-error').querySelector('button')!.click()
      await expect.poll(said).toEqual([])
      expect(cards(m)).toEqual([ROOT, 'first-helper'])
      page.resolve(pageOf('second-helper'))
      await expect.poll(() => cards(m)).toEqual([ROOT, 'second-helper'])
      expect(m.all('forest-drawn')).toHaveLength(1)
    },
  )

  it('shows a time window the person chooses page by page, at once', async () => {
    const m = await shownWhole()
    const page = nextPageWaits('second-helper')
    m.q('forest-window-week').click()
    await expect.poll(() => cards(m)).toEqual([ROOT])
    page.resolve(pageOf('second-helper'))
    await expect.poll(() => cards(m)).toEqual([ROOT, 'second-helper'])
  })

  it('keeps what a first opening has got when it and the next reading fail', async () => {
    const page = nextPageWaits('first-helper')
    const m = await open()
    await expect.poll(() => cards(m)).toEqual([ROOT])
    page.resolve({ ...pageOf('first-helper'), gone: ['first-helper'] })
    await expect.poll(() => m.all('forest-error').length).toBe(1)
    runtime.forestReading.mockRejectedValue(new Error('The work ledger is unavailable'))
    const reads = runtime.forestReading.mock.calls.length
    await changedInItsTurn({ what: 'work' })
    await expect.poll(() => runtime.forestReading.mock.calls.length).toBeGreaterThan(reads)
    await forestDrawn()
    expect(cards(m)).toEqual([ROOT])
    expect(m.all('forest-error')).toHaveLength(1)
  })

  it('still says so when the first opening fails', async () => {
    runtime.forestReading.mockRejectedValueOnce(new Error('The work ledger is unavailable'))
    const m = await open()
    await expect
      .poll(() => m.all('forest-error')[0]?.textContent)
      .toContain('Could not finish reading the graph.')
  })
})
