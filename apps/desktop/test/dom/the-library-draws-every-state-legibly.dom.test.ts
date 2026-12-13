import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { ALL_PROVIDER_FOLDERS } from '../../src/shared/runtime-ipc'
import SessionLibrary, { recencyOf } from '../../src/renderer/src/components/SessionLibrary.vue'
import { luminance, mount, over, paintedBackground, parseColor, type Mounted } from './harness'
import {
  cleanUp,
  NOW,
  DAY,
  TODAY,
  entry,
  ZOO,
  page,
  stubbed,
  reads,
  stub,
  open,
  sleep,
  search,
  named,
  overflowing,
} from './library-layout.fixture'

/**
 * Every state the library's design draws renders at three widths, and the surface is legible on paper
 * as well as on chrome. The shared fixture is `library-layout.fixture.ts`.
 */

afterEach(cleanUp)

/* ------------------------------------------------------------------ 4 · every state */

/** The six the mock's switcher offers, each with the element that proves it is the one on screen. */
const STATES = [
  { what: 'the list', evidence: 'library-rows' },
  { what: 'the 200-row truth', evidence: 'library-window-note' },
  { what: 'first run', evidence: 'library-first-run' },
  { what: 'no match', evidence: 'library-no-match' },
  { what: 'the read failed', evidence: 'library-error' },
  { what: 'skipped, opened', evidence: 'library-skipped' },
] as const

async function openState(
  what: (typeof STATES)[number]['what'],
  box: { width: number; theme?: 'light' | 'dark' },
): Promise<Mounted> {
  if (what === 'no match') {
    const m = await open(
      (query) => (query === '' ? page() : page({ entries: [], matched: 0 })),
      box,
    )
    await search(m, 'adyen refund webhook')
    return m
  }
  if (what === 'first run') {
    const empty = page({ entries: [], matched: 0 })
    return open(
      { ...empty, counts: { ...empty.counts, total: 0 }, skipped: [], skippedTotal: 0 },
      box,
    )
  }
  if (what === 'the read failed') {
    // The only way this surface produces its banner: the read itself throws.
    stub(() => page())
    stubbed().api!.runtime.listLibrary = () =>
      Promise.reject(new Error('EACCES: permission denied'))
    const m = mount(SessionLibrary, {}, { width: box.width, height: 900 })
    await nextTick()
    await nextTick()
    return m
  }
  const m = await open(what === 'the 200-row truth' ? page({ matched: 2041 }) : page(), box)
  if (what === 'skipped, opened') (m.q('library-skipped') as HTMLDetailsElement).open = true
  return m
}

describe('every state the design draws renders, at three widths (104 §3)', () => {
  // The app at 1360 / 1120 / 900 with its ~265px rail beside it — the mock's own three widths,
  // measured as what the library column actually gets.
  const WIDTHS = [1095, 855, 635]

  /**
   * ⚠️ **The theme axis is gone; the width axis is the one that was ever measuring anything** (344).
   * This matrix ran twelve mounts where six would do: nothing in `overflowing()` reads a colour, so
   * the `dark` half asserted the same geometry a second time under a different label. The surface
   * now renders one scheme and the attribute is checked as a VALUE rather than echoed back from the
   * input — an echo is satisfied by whatever the component happens to render, which is exactly the
   * assertion that stops being worth anything once there is a single right answer.
   */
  for (const state of STATES) {
    it(`${state.what}`, async () => {
      for (const width of WIDTHS) {
        const m = await openState(state.what, { width })
        // The state is genuinely on screen — `q` throws if it is not, so the width sweep below
        // can never be a walk over a banner.
        m.q(state.evidence)
        expect(m.q('session-library').getAttribute('data-chat-theme')).toBe('light')
        const wide = overflowing(m)
        expect(wide, `${state.what} at ${width}px:\n  ${wide.join('\n  ')}`).toEqual([])
        m.unmount()
      }
    })
  }

  it('first run and no match are two states, not one — each excludes the other', async () => {
    const empty = page({ entries: [], matched: 0 })
    const fresh = await open(
      { ...empty, counts: { ...empty.counts, total: 0 }, skipped: [], skippedTotal: 0 },
      {},
    )
    expect(fresh.q('library-first-run').textContent).toContain('Nothing swept yet')
    // Card 481 (L7): the first run says it is empty and names the existing New conversation route.
    expect(fresh.q('library-first-run').parentElement?.textContent).toContain('No conversations')
    expect(fresh.q('library-first-run').parentElement?.textContent).toContain('New conversation')
    expect(fresh.q('session-library').textContent).not.toContain('provider home')
    expect(fresh.all('library-no-match')).toEqual([])
    fresh.unmount()

    const miss = await open((query) => (query === '' ? page() : page({ entries: [], matched: 0 })))
    await search(miss, 'adyen refund webhook')
    // It names what was typed, which is the whole difference between the two.
    expect(miss.q('library-no-match').textContent).toContain('adyen refund webhook')
    expect(miss.all('library-first-run')).toEqual([])
    // And the search really reached the main process rather than filtering the page in hand.
    expect(reads.at(-1)?.query).toBe('adyen refund webhook')
  })

  it('a search miss leaves no conversation rows outside the search', async () => {
    const m = await open((query) => (query === '' ? page() : page({ entries: [], matched: 0 })))
    expect(m.all('library-rows')).toHaveLength(1)
    await search(m, 'no matching conversation')
    expect(m.q('library-no-match').textContent).toContain('no matching conversation')
    expect(m.all('library-rows')).toHaveLength(0)
    expect(m.host.textContent).not.toContain('Recorded conversations')
  })

  it('a read that failed gets the banner and NOTHING ELSE — no invented empty state', async () => {
    /**
     * ⚠️ **Three of the review's seven angles found this independently, and the state matrix above
     * did not** (105 review). The matrix asserts `library-error` is present; it never asked what
     * else was. `load()`'s catch leaves `page` null on purpose, so `counts` was null, `firstRun`
     * computed true off the `?? 0`, and the surface printed the reassuring "Nothing swept yet —
     * start a conversation" directly beneath "Couldn't read your provider homes: EACCES". One of
     * those two sentences was invented, and it was the calm one.
     */
    const m = await openState('the read failed', { width: 1095 })
    expect(m.q('library-error').textContent).toContain('EACCES')
    // 169 §2 · and the head above it names whose folders could not be read, rather than ours.
    expect(m.q('session-library').textContent).toContain(`Couldn't read ${ALL_PROVIDER_FOLDERS}`)
    expect(m.q('session-library').textContent).not.toContain('provider home')
    expect(m.all('library-empty'), 'no empty state describes a failed read').toEqual([])
    expect(m.all('library-first-run')).toEqual([])
    expect(m.all('library-no-match')).toEqual([])
    // …and it does not claim a list it does not have.
    expect(m.q('session-library').textContent).not.toContain('The list below')

    // The paired positive: when a read DOES land, the empty state is exactly what appears.
    m.unmount()
    const empty = page({ entries: [], matched: 0 })
    const fresh = await open({
      ...empty,
      counts: { ...empty.counts, total: 0 },
      skipped: [],
      skippedTotal: 0,
    })
    fresh.q('library-first-run')
  })

  it('while a keystroke is still settling the surface says "reading", not a stale answer', async () => {
    /**
     * ⚠️ **Two review findings, one cause.** `loading` used to be set inside `load()`, 180ms after
     * the keystroke, so for that whole window the page in hand belonged to the PREVIOUS query:
     * backspacing from a zero-match term printed *Nothing matches "<the new term>"* about the old
     * term's result, and clearing the box entirely fell through to "No conversations to show" while
     * the counts line above still said eight.
     */
    const m = await open((query) => (query === '' ? page() : page({ entries: [], matched: 0 })))
    await search(m, 'zzzznomatch')
    m.q('library-no-match')

    // Now clear it. Synchronously — before the debounce fires — nothing may claim an answer.
    const box = m.q('library-search') as HTMLInputElement
    box.value = ''
    box.dispatchEvent(new Event('input'))
    await nextTick()
    expect(m.all('library-empty'), 'a query in flight has no answer to show').toEqual([])
    expect(m.q('session-library').textContent).toContain('Reading')

    // …and once it lands, the list is back. Without this the assertion above would be satisfied by
    // a surface that had simply stopped rendering.
    await sleep(260)
    await nextTick()
    await nextTick()
    expect(m.q('library-rows').querySelectorAll('.row').length).toBe(ZOO.length)
  })

  it('the skipped foot reports the TOTAL, and says how many it did not list', async () => {
    const m = await open(page({ skippedTotal: 51 }))
    const skipped = m.q('library-skipped')
    expect(skipped.querySelector('summary')!.textContent).toContain('51')
    expect(skipped.textContent).toContain('50 more')
  })

  it('the head does not scroll away from under a long list (104 §6.7)', async () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      entry({ id: `row-${i}`, updatedAt: NOW - i * DAY }),
    )
    const m = await open(page({ entries: many, matched: many.length }))
    const scroller = m.q('session-library').querySelector('.lib-scroll') as HTMLElement
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)

    const search = m.q('library-search').getBoundingClientRect().top
    const firstRow = m.q('library-rows').getBoundingClientRect().top
    scroller.scrollTop = scroller.scrollHeight

    // ⚠️ **That the scroll HAPPENED is half the assertion, and without it the test passes on a
    // surface that cannot scroll at all** — found by deleting `overflow-y` and watching this stay
    // green, because an unscrollable box pins `scrollTop` at 0 and the head trivially "stays put".
    expect(scroller.scrollTop, 'the list must actually have scrolled').toBeGreaterThan(0)
    await nextTick()
    expect(m.q('library-rows').getBoundingClientRect().top, 'the list moved').toBeLessThan(firstRow)
    expect(m.q('library-search').getBoundingClientRect().top, 'the search did not').toBe(search)
  })

  it('…and it still holds where the row runs out of room, which is where it stopped holding', async () => {
    /**
     * ⚠️ **300px, and the number is measured rather than picked.** With `flex-wrap` deleted from
     * the two row lines this list is SILENT at 400 and at 320 — `min-width: 0` lets the title and
     * the `cwd` ellipsise, so the row absorbs the first two steps down — and it only reports at
     * **300px**, where the size and the provenance phrase (both `flex: 0 0 auto`, both unshrinkable)
     * finally have nowhere to go: 205px of content in a 199px line. 103 found the same shape and
     * this is the second time it has been the difference between a real assertion and a decorative
     * one, so the width that bites is written down instead of a rounder number that does not.
     */
    for (const width of [400, 320, 300]) {
      const m = await open(page({ matched: 2041 }), { width })
      const wide = overflowing(m)
      expect(wide, `at ${width}px:\n  ${wide.join('\n  ')}`).toEqual([])
      m.unmount()
    }
  })

  it('…because the row lines WRAP rather than shrink past legibility', async () => {
    // The property, stated positively — the sweep above says "nothing sticks out", which a row that
    // had simply been deleted would also satisfy. At 300px the second line's last part sits BELOW
    // its first; at 1095 they are on one line. Both halves, so neither can pass alone.
    // ⚠️ Bands, not `top` values. The parts of the line sit on a shared BASELINE, so parts of one
    // visual line can legitimately have different `top`s.
    // "Wrapped" is the only unambiguous reading: the last part starts below the first part ends.
    const measure = async (width: number): Promise<{ wrapped: boolean; count: number }> => {
      const m = await open(page(), { width })
      const line = m.q('library-row-home::unimported').querySelector('.rail-copy > small')!
      const parts = [...line.querySelectorAll<HTMLElement>(':scope > span > span')]
      const first = parts[0]!.getBoundingClientRect()
      const last = parts.at(-1)!.getBoundingClientRect()
      const out = { wrapped: last.top >= first.bottom, count: parts.length }
      m.unmount()
      return out
    }
    const narrow = await measure(300)
    const wide = await measure(1095)
    expect(narrow.count, 'the line under test has to have parts to wrap').toBeGreaterThan(2)
    expect(wide.wrapped, 'at 1095px the whole line fits on one row').toBe(false)
    expect(narrow.wrapped, 'at 300px it must break onto a second row').toBe(true)
  })

  it('…and the width sweep fires — a row that cannot wrap is named, and removing it is silent', async () => {
    // Non-vacuity for every `toEqual([])` above. Without this, `overflowing` returning nothing is
    // equally consistent with "nothing overflows" and "the walk stepped over everything".
    const m = await open(page(), { width: 400 })
    const stiff = document.createElement('div')
    stiff.dataset.cy = 'stiff'
    stiff.style.cssText = 'display:flex;flex-wrap:nowrap'
    stiff.innerHTML = '<span style="flex:0 0 900px">wider than the column</span>'
    m.q('library-rows').append(stiff)

    expect(overflowing(m).join('\n')).toContain('[data-cy=stiff]')
    stiff.remove()
    expect(overflowing(m)).toEqual([])
  })

  it('the recency bands are drawn from `updatedAt`, and an empty band is not drawn at all', async () => {
    expect(recencyOf(TODAY, NOW)).toBe('today')
    expect(recencyOf(NOW - 3 * DAY, NOW)).toBe('week')
    expect(recencyOf(NOW - 40 * DAY, NOW)).toBe('older')

    const m = await open(
      page({
        entries: [
          entry({ id: 'a', updatedAt: TODAY }),
          entry({ id: 'b', updatedAt: NOW - 40 * DAY }),
        ],
        matched: 2,
      }),
    )
    m.q('library-band-today')
    m.q('library-band-older')
    expect(m.all('library-band-week')).toEqual([])
  })
})

/* ------------------------------------------------------------------ 5 · legibility */

/** What one element's ink actually reads as against what is actually behind it. */
function contrastOf(el: Element): number {
  const fg = parseColor(getComputedStyle(el).color)
  if (fg === null) return Infinity
  const bg = paintedBackground(el)
  const [hi, lo] = [luminance(over(fg, bg)), luminance(bg)].sort((a, b) => b - a) as [
    number,
    number,
  ]
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * Every element that draws its own words, and how legible each one is where it sits.
 *
 * Only elements with a TEXT NODE of their own — a wrapper inherits a colour it does not paint, and
 * counting it would report the same pair many times. Only elements with a box: a `<summary>`'s
 * hidden children have no layout and no contrast to have.
 */
function unreadable(m: Mounted, floor: number, seen = 40): string[] {
  const root = m.q('session-library')
  const out: string[] = []
  let walked = 0
  for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
    const own = [...el.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '',
    )
    if (!own || el.getClientRects().length === 0) continue
    walked++
    const ratio = contrastOf(el)
    if (ratio < floor) out.push(`${named(el)} — ${ratio.toFixed(2)}:1`)
  }
  // ⚠️ **The floor is asserted INSIDE the walk, so `toEqual([])` cannot pass over an empty one.**
  // Every filter above is a way for this to see nothing — a `getClientRects` that returns empty
  // because the surface never mounted would report a clean sweep having looked at zero elements,
  // which is the vacuous pass this whole file is written against. Measured: 70.
  expect(
    walked,
    `the contrast walk covered only ${walked} elements — it saw nothing`,
  ).toBeGreaterThanOrEqual(seen)
  return out
}

describe('the surface is legible on paper as well as on chrome (091, 083 §5.1)', () => {
  /**
   * ⚠️ **3.0, and it is measured rather than chosen.** The floor is not 4.5 because this surface
   * deliberately runs part of its type at `--faint`, which the APPROVED DARK DESIGN already ships
   * below 4.5 — `chat-theme.test.ts` says so in as many words and holds light to "no worse than
   * dark" for exactly that ramp. 3.0 is the WCAG large-text bar and is what separates "quiet" from
   * "unreadable"; the defect 091 found measured 1.50.
   *
   * Measured across 70 elements at six widths: the worst in dark is the row's clock at **3.24**
   * (`--faint` on `--panel-2`) and the worst in light is the counts line at **4.34**. So the floor
   * has 0.24 of headroom in its tightest case, and it is honest about which case that is.
   */
  const FLOOR = 3.0

  // ⚠️ **Both ramps still run** (344). The surface ships `light`, so `dark` is set on the carrier —
  // and it is still a real question, because `:root` is what the titlebar, the rail and every
  // overlay read, and a row that is unreadable there is unreadable somewhere a person looks.
  for (const theme of ['dark', 'light'] as const) {
    it(`nothing in the list is unreadable in ${theme}`, async () => {
      const m = await open(page({ matched: 2041 }), { theme })
      ;(m.q('library-skipped') as HTMLDetailsElement).open = true
      await nextTick()
      const bad = unreadable(m, FLOOR)
      expect(bad, `below ${FLOOR}:1 in ${theme}:\n  ${bad.join('\n  ')}`).toEqual([])
    })
  }

  for (const theme of ['dark', 'light'] as const) {
    it(`the danger banner is legible in ${theme} too`, async () => {
      /**
       * ⚠️ **The sweep above never mounted this state, and one of its pairings is measured by
       * nothing else in the repo** (105 review). `.b-foot` is `--muted` on `--danger-bg`, a pair
       * `chat-theme.test.ts`'s `PAIRS` list does not carry — it checks the three `--danger-text-*`
       * inks against that background and no other. So the banner's quietest line had no floor
       * anywhere. It has one now, and it is measured on the composited page rather than on tokens.
       */
      const m = await openState('the read failed', { width: 1095, theme })
      // The banner is genuinely on screen — otherwise this walks over an empty surface.
      m.q('library-error')
      const bad = unreadable(m, FLOOR, 3)
      expect(bad, `below ${FLOOR}:1 on the banner:\n  ${bad.join('\n  ')}`).toEqual([])
    })
  }

  it('…and the detector fires — an invisible line is named, and removing it restores silence', async () => {
    const m = await open(page())
    const ghost = document.createElement('p')
    ghost.dataset.cy = 'ghost'
    // Ink the exact colour of the page it sits on: contrast 1.00, the defect in its purest form.
    ghost.style.color = getComputedStyle(m.q('session-library')).backgroundColor
    ghost.textContent = 'you cannot read this'
    m.q('library-rows').append(ghost)

    expect(unreadable(m, FLOOR).join('\n')).toContain('[data-cy=ghost]')
    ghost.remove()
    expect(unreadable(m, FLOOR)).toEqual([])
  })

  it('light really is a different page, not the same one relabelled', async () => {
    // Without this the runs above could all be measuring the dark theme — which is precisely what
    // 091 found shipping: the attribute was there and the page never changed.
    //
    // ⚠️ **The two mounts are the same mount since 344**, differing only in the carrier's value: the
    // surface ships `light`, so `dark` is what has to be asked for. That inversion is the claim —
    // the shipped page is the paper one — and it is stronger than the old pair, which could have
    // been satisfied by a prop that happened to work while the shipped default was the other value.
    const paper = await open(page())
    const paperBg = paintedBackground(paper.q('session-library'))
    paper.unmount()
    const dark = await open(page(), { theme: 'dark' })
    expect(luminance(paperBg)).toBeGreaterThan(
      luminance(paintedBackground(dark.q('session-library'))) + 0.5,
    )
  })
})
