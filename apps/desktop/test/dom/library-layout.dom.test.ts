import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import SessionLibrary, {
  originChipOf,
  windowNoteShows,
} from '../../src/renderer/src/components/SessionLibrary.vue'
import { mount, paintedBackground, parseColor, type Mounted } from './harness'
import {
  cleanUp,
  entry,
  ZOO,
  page,
  stubbed,
  stub,
  open,
  search,
  named,
} from './library-layout.fixture'

/**
 * **The session library, rebuilt to 104's design** (105).
 *
 * ⚠️ **Why this is a browser test and not a `*.render.test.ts`.** Four of this task's criteria are
 * about things an SSR string cannot answer, and 083 is the file that established the distinction:
 *
 *  - *"the surface cannot overflow horizontally"* — a rendered string has no layout, so
 *    `scrollWidth` does not exist for it to be compared against anything.
 *  - *"a readable row has no button and THE ROW is the target"* — the claim is about what a click
 *    at a point on the page reaches, which needs a hit-testable document.
 *  - *"the surface is legible in light"* — 091 caught the original defect by COMPOSITED contrast:
 *    the library declared `data-chat-theme` and painted no page of its own, so paper ink landed on
 *    the dark app frame. No element's own declarations were wrong; what was wrong was what showed
 *    through them, which only a real cascade can report.
 *  - *"every state renders, both themes, three widths"* — the widths are the point.
 *
 * ⚠️ **`overflowing` below is a second copy of `launcher-layout.dom.test.ts`'s**, and that is named
 * rather than hidden. Sharing it needs hoisting it into `harness.ts`, and the harness is deliberately
 * about mounting and paint rather than about any one surface's layout rules. Two copies can drift;
 * if they do, these two files will disagree about what "too wide" means, and this comment is where
 * to look.
 */

afterEach(cleanUp)

/* ------------------------------------------------------------------ 1 · the window note */

describe('the list says when it is a window, and only then (104 §1)', () => {
  it('is silent when nothing is truncated — and the list it is silent about is real', () => {
    // The pairing 103's review asked for: an absence asserted on a surface where the thing could
    // not have appeared is an absence about nothing. The rows are the positive.
    expect(windowNoteShows({ shown: 179, matched: 179 })).toBe(false)
    expect(windowNoteShows({ shown: 0, matched: 0 })).toBe(false)
  })

  it('speaks the moment the cap bites, and names both numbers', () => {
    expect(windowNoteShows({ shown: 200, matched: 201 })).toBe(true)
    expect(windowNoteShows({ shown: 200, matched: 2041 })).toBe(true)
  })

  it('rendered: silent at 8 of 8', async () => {
    const m = await open(page())
    m.q('library-rows')
    expect(m.all('library-window-note')).toEqual([])
  })

  it('rendered: spoken at 8 of 2041, in the words that name search as the way past it', async () => {
    const m = await open(page({ matched: 2041 }))
    const note = m.q('library-window-note').textContent ?? ''
    // Both numbers, because "showing the most recent" without them is a shrug, and the number that
    // matters is `matched` — what the query actually found — not `counts.total`.
    expect(note).toContain('8')
    expect(note).toContain('2041')
    expect(note.toLowerCase()).toContain('search')
    // And the list is still there: a truncation note that replaced the rows would be a worse lie
    // than the silence it fixes.
    expect(m.q('library-rows').querySelectorAll('.row').length).toBe(ZOO.length)
  })

  it('and once you are already in the box, it stops telling you to use the box', async () => {
    // 105 review: "Search to reach the rest", read by somebody who has just searched and is still
    // capped, is advice to do the thing they did. From there the remedy is a narrower term.
    const m = await open(() => page({ matched: 2041 }))
    expect(m.q('library-window-note').textContent).toContain('Search to reach the rest')
    await search(m, 'parser')
    expect(m.q('library-window-note').textContent).toContain('Narrow the search to reach the rest')
  })

  it('the note reads `matched`, not `counts.total` — a narrowed search is not a truncation', async () => {
    // 4 of 4 matched, out of a library of 900. `counts` is the whole library and never moves with
    // the query, so a note built on it would fire on every search that narrowed anything.
    const four = ZOO.slice(0, 4)
    const m = await open(
      page({ entries: four, matched: four.length, counts: { ...page().counts, total: 900 } }),
    )
    expect(m.q('library-counts').textContent).toContain('900')
    expect(m.all('library-window-note')).toEqual([])
  })
})

/* ------------------------------------------------------------------ 2 · the row */

describe('a readable row is the target, and carries no action-column button (104 §2)', () => {
  const rowOf = (m: Mounted, id: string): HTMLElement => m.q(`library-row-${id}`)
  // The shared row's title, and its folder: the first part after the provider.
  const titleOf = (r: HTMLElement) => r.querySelector<HTMLElement>('.rail-copy strong')!
  const folderOf = (r: HTMLElement) => r.querySelector<HTMLElement>('.rail-standing-tail > span')!

  it('a current file can be rebuilt, archived or deleted, and the row is the read target', async () => {
    const m = await open(page())
    const row = rowOf(m, 'ours::current')
    const buttons = [...row.querySelectorAll('button')]
    // A conversation this app records also offers Archive, and Delete, which opens a confirmation.
    expect(buttons.map(named)).toEqual([
      '[data-cy=library-rebuild-ours::current]',
      '[data-cy=library-archive-ours::current]',
      '[data-cy=library-delete-ours::current]',
      '[data-cy=library-read-ours::current]',
    ])

    // Rebuild is an action button; the controls for looking at a row remain flat.
    const rebuild = m.q('library-rebuild-ours::current')
    expect(getComputedStyle(rebuild).borderTopWidth).toBe('1px')
    for (const button of buttons.filter((button) => button !== rebuild)) {
      const style = getComputedStyle(button)
      expect(style.borderTopWidth).toBe('0px')
      expect(parseColor(style.backgroundColor)?.[3] ?? 0).toBe(0)
    }
  })

  it('clicking the row body opens it — the row is the target, not the cue', async () => {
    const m = await open(page())
    const row = rowOf(m, 'ours::current')
    // The title, which is as far from the cue as this row gets.
    titleOf(row).click()
    expect(m.opened.map((e) => e.id)).toEqual(['ours::current'])
  })

  it('an unreadable recording offers explicit Open without making the whole row a target', async () => {
    const m = await open(page())
    const row = rowOf(m, 'ours::nothing')
    // It is recorded here, so it can be archived or deleted; nothing to read, so no read cue.
    expect([...row.querySelectorAll('.row-act button')].map(named)).toEqual([
      '[data-cy=library-archive-ours::nothing]',
      '[data-cy=library-delete-ours::nothing]',
      '[data-cy=sessions-open-' + ZOO.find((e) => e.id === 'ours::nothing')!.recordId + ']',
    ])
    titleOf(row).click()
    expect(m.opened).toEqual([])
    row.querySelector<HTMLButtonElement>('[data-cy^="sessions-open-"]')!.click()
    expect(m.opened.map((item) => item.id)).toEqual(['ours::nothing'])
    // The control: a row this app holds no record of offers no Delete.
    expect(m.all('library-delete-home::unimported')).toEqual([])
  })

  it('a click that lands on a control belongs to the control, not to the row', async () => {
    const m = await open(page())
    // Rebuild sits INSIDE a readable row. Pressing it must not also open the conversation.
    m.q('library-rebuild-home::stale').click()
    await nextTick()
    expect(m.opened).toEqual([])

    /**
     * ⚠️ **And the cue is where that guard is actually observable — the Rebuild press is not.**
     * Measured while mutation-testing this file: with the `closest('button')` guard deleted, the
     * Rebuild press STILL does not open the row. `rebuildEntry` mutates reactive state before the
     * event has finished bubbling, Vue re-patches the row's own click invoker during the flush,
     * and its invoker then declines an event whose `timeStamp` predates the attachment. That is a
     * property of the framework, not of this surface, and a guard "covered" by it is not covered.
     *
     * The read cue has no such accident: its handler emits and touches no state, so without the
     * guard the row's handler runs too and ONE press opens the conversation TWICE. That is the
     * user-visible shape of the defect, so that is what is asserted.
     */
    m.q('library-read-ours::current').click()
    await nextTick()
    expect(
      m.opened.map((e) => e.id),
      'one press, one open',
    ).toEqual(['ours::current'])
  })

  it('a click that ends a text selection is a copy, not a navigation', async () => {
    const m = await open(page())
    const cwd = folderOf(rowOf(m, 'ours::current'))
    const range = document.createRange()
    range.selectNodeContents(cwd)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    expect(selection.toString().trim()).not.toBe('')

    cwd.click()
    expect(m.opened).toEqual([])

    // Paired positive — with the selection dropped, the same click opens it. Without this the test
    // above passes for any reason at all, including the row never having been a target.
    selection.removeAllRanges()
    cwd.click()
    expect(m.opened.map((e) => e.id)).toEqual(['ours::current'])

    /**
     * ⚠️ **…and a selection in a DIFFERENT row does not disable this one** (105 review). The guard
     * reads `window.getSelection()`, which is a property of the page and not of the row under the
     * cursor, so the unscoped version refused every click on the whole list while any text anywhere
     * stayed highlighted — silently, with nothing on screen to explain it.
     */
    const elsewhere = document.createRange()
    elsewhere.selectNodeContents(folderOf(rowOf(m, 'home::stale')))
    selection.removeAllRanges()
    selection.addRange(elsewhere)
    expect(selection.toString().trim()).not.toBe('')

    cwd.click()
    expect(
      m.opened.map((e) => e.id),
      'a selection in another row must not disable this one',
    ).toEqual(['ours::current', 'ours::current'])
    selection.removeAllRanges()
  })

  it('Import is the lone accent CTA, and only where nothing is readable yet', async () => {
    const m = await open(page())
    const row = rowOf(m, 'home::unimported')
    expect([...row.querySelectorAll('button')].map(named)).toEqual([
      '[data-cy=library-import-home::unimported]',
    ])
    // It is the one control on this surface painted in the accent ramp.
    const bg = parseColor(getComputedStyle(m.q('library-import-home::unimported')).backgroundColor)
    expect(bg?.[3] ?? 0).toBeGreaterThan(0)
    // And no readable row anywhere offers one.
    for (const id of ['ours::current', 'home::stale', 'only::here']) {
      expect(m.all(`library-import-${id}`)).toEqual([])
    }
  })

  it('⛔ …and `recordId === null` is what "nothing readable yet" MEANS (119)', async () => {
    /**
     * ⚠️ **The negatives above are all confounded by `readable`**, so none of them could have
     * caught the condition being widened. `119` was asked whether `canImport`'s `recordId === null`
     * should be relaxed to cover an adopted row whose transcript we do not hold — a row we HAVE and
     * hold nothing of — and the answer is no: this Import gives a file in the user's home a row
     * here, and that row already has one. Widening it would import a second copy of a conversation
     * we already hold. That row's import lives on the closed-conversations row instead, as its own
     * command, and this asserts the condition it was not allowed to weaken to get there.
     */
    const held = entry({
      id: 'ours::empty',
      recordId: 'sess_held',
      origin: 'ours',
      readable: false,
      onDisk: false,
      bytes: null,
      derived: null,
      title: 'Adopted, and we hold none of its messages',
      unresumableReason: 'a sub-agent conversation — another agent drove it',
      child: { parentSessionId: 'parent-thread', depth: 1, nickname: 'Turing', role: null },
    })
    const m = await open(page({ entries: [held, ...ZOO], matched: ZOO.length + 1 }))

    // Not readable, and still no Import — because we already hold the row.
    expect(m.all('library-import-ours::empty')).toEqual([])
    // ⚑ **The paired positive on the same page, through the same render**: the row that genuinely
    // has no record of ours does offer it. Without this the assertion above would be satisfied by a
    // library that had stopped drawing Import anywhere.
    expect(m.all('library-import-home::unimported')).toHaveLength(1)
  })

  it('an import that took nothing is not painted like an import that had nothing to do', async () => {
    /**
     * ⚠️ **Endings that took nothing fell through to the benign colour** (105 review).
     * `rebuildEntry` maps its outcomes into three tones on purpose; `importEntry` stores the host's
     * word verbatim, so an ending the CSS did not know rendered in exactly the ink of
     * `up-to-date`, which means "you already have all of it". Opposite answers, one colour.
     */
    stub(() => page())
    stubbed().api!.runtime.importUserHomeSession = () =>
      Promise.resolve({
        outcome: 'nothing-readable',
        sessionId: null,
        readable: false,
        note: 'Its file holds no readable conversation.',
      })
    const m = mount(SessionLibrary, {}, { width: 1095, height: 900 })
    await nextTick()
    await nextTick()

    m.q('library-import-home::unimported').click()
    await nextTick()
    await nextTick()
    await nextTick()

    const line = m.q('library-outcome-home::unimported')
    expect(line.dataset.outcome).toBe('nothing-readable')
    const warned = parseColor(getComputedStyle(line).color)!
    // Warmer than it is cool — the amber register, not the neutral one.
    expect(warned[0]! - warned[2]!).toBeGreaterThan(20)
  })

  it('the one surviving provenance phrase is on the one row that earns it', async () => {
    // Four of `provenance()`'s five branches were unreachable and are gone (105 review). This is
    // the one that is reachable, and it is only reachable where Import is offered.
    //
    // ⚠️ **169 §2 · it names the program now.** *"your provider home"* was this app's word for
    // `~/.claude`, on the one row whose whole point is that the conversation is over there.
    const m = await open(page())
    expect(rowOf(m, 'home::unimported').textContent).toContain(
      "in Claude's own folder, not imported",
    )
    expect(rowOf(m, 'home::unimported').textContent).not.toContain('provider home')
    for (const id of ['ours::current', 'home::stale', 'only::here']) {
      expect(rowOf(m, id).textContent).not.toContain('not imported')
    }
  })

  it('the head counts in plain words, and names imported ones only when there are some', async () => {
    const none = { ours: 1, userHome: 0, restored: 0, imported: 0, notImported: 0, onlyHere: 0 }
    const said = async (counts: object) => {
      const m = await open(page({ counts: { ...page().counts, ...none, ...counts } }))
      return m.q('library-counts').textContent?.replace(/\s+/g, ' ').trim()
    }
    expect(await said({ total: 1 })).toBe('1 conversation')
    expect(await said({ total: 2, ours: 2 })).toBe('2 conversations')
    expect(await said({ total: 5, userHome: 3, imported: 3 })).toBe('5 conversations · 3 imported')
    expect(await said({ total: 4, userHome: 2, notImported: 2 })).toBe(
      '4 conversations · 2 not imported',
    )
  })

  it('the origin chip says which of the four a row is, from the same fields the phrase reads', () => {
    const chip = (e: Omit<Parameters<typeof originChipOf>[0], 'provider'>) =>
      originChipOf({ provider: 'claude', ...e })?.label
    // One that ran here is the ordinary case, and says nothing.
    expect(chip({ origin: 'ours', recordId: 'r', onDisk: false })).toBeUndefined()
    // 169 §2 · the chip reads the row's own provider rather than naming the layer it lives in.
    expect(chip({ origin: 'user-home', recordId: null, onDisk: true })).toBe("in Claude's folder")
    expect(
      originChipOf({ provider: 'codex', origin: 'user-home', recordId: null, onDisk: true })?.label,
    ).toBe("in Codex's folder")
    expect(chip({ origin: 'user-home', recordId: 'r', onDisk: true })).toBe('imported')
    // The one the sweep exists for: we hold it and the provider does not.
    expect(chip({ origin: 'user-home', recordId: 'r', onDisk: false })).toBe('only here')
  })

  it('the chip is rendered once on every row that did not run here, and “only here” is not painted as a caution', async () => {
    const m = await open(page())
    for (const e of ZOO)
      expect(rowOf(m, e.id).querySelectorAll('.row-mark')).toHaveLength(e.origin === 'ours' ? 0 : 1)
    const only = rowOf(m, 'only::here').querySelector('.row-mark')!
    expect(only.textContent!.trim()).toBe('only here')
    // 104's rule: it is the sweep's value, not a warning. The amber ramp is reserved for `behind`.
    const amber = getComputedStyle(m.q('library-behind-home::stale').querySelector('.txt')!).color
    expect(getComputedStyle(only).color).not.toBe(amber)
  })

  it('a continuation reason remains on an app recording and stays off origin-only imports', async () => {
    const m = await open(page())
    expect(m.q('library-why-ours::nothing').textContent).toContain('no turn was ever taken')
    // Not on the un-imported row: the Import button beside it already says it, louder.
    expect(m.all('library-why-home::unimported')).toEqual([])
    expect(m.all('library-why-ours::current')).toEqual([])

    /**
     * ⚠️ **The clause that had nothing covering it: `!entry.readable`** (105 review, and the first
     * fix for it picked the wrong row.) The witness has to fail EVERY other clause: readable, ours
     * to read (so no Import), `current` (so no Rebuild), and carrying a reason. `only::here` is
     * exactly that — and it is what a conversation adopted out of a user home actually looks like,
     * since the store fills the reason on every one of them. `home::stale` is not a witness: its
     * `stale` derived state suppresses the line through `!canRebuild` regardless.
     *
     * Delete `!entry.readable` and this row grows "Can't be carried on" under a working Read cue.
     */
    const witness = ZOO.find((e) => e.id === 'only::here')!
    expect({
      readable: witness.readable,
      importable: witness.recordId === null,
      rebuildable: witness.derived === 'stale' || witness.derived === 'failed',
      hasReason: witness.unresumableReason !== null,
    }).toEqual({ readable: true, importable: false, rebuildable: false, hasReason: true })
    expect(m.q('library-why-only::here').textContent).toContain(witness.unresumableReason)
  })

  it('…and a retryable transcript can still be unable to continue', async () => {
    /**
     * The other missing clause (105 review). The store reaches `failed` off the failure column
     * BEFORE it looks at whether anything is present, so unreadable-and-failed is a real row — and
     * it was drawing "Can't be carried on" directly above a live **Try again**. The sentence is not
     * false there; its justification is, because the row plainly does offer something.
     */
    const stuck = entry({
      id: 'ours::retryable',
      origin: 'ours',
      providerSessionId: null,
      readable: false,
      bytes: null,
      derived: 'failed',
      title: 'Unreadable, and the last rebuild failed',
      unresumableReason:
        'we can no longer read where this conversation lives, so it cannot be reopened',
      child: null,
    })
    const m = await open(page({ entries: [stuck], matched: 1 }))
    m.q('library-rebuild-ours::retryable')
    expect(m.q('library-why-ours::retryable').textContent).toContain('cannot be reopened')
  })
})

/* ------------------------------------------------------------------ 3 · derived */

describe('a row with nothing wrong says nothing about completeness (065, 104 §2)', () => {
  it('current files offer Rebuild without a completeness warning; recorded rows have neither', async () => {
    const m = await open(page())

    // The negatives — and they are asserted in the SAME mount as the positives below, so neither
    // can pass over an empty list.
    for (const id of ['ours::null', 'only::here']) {
      expect(m.all(`library-behind-${id}`), `${id} claimed something about completeness`).toEqual(
        [],
      )
      expect(m.all(`library-rebuild-${id}`)).toEqual([])
    }
    expect(m.q('library-rebuild-ours::current').textContent!.trim()).toBe('Rebuild')
    expect(m.q('library-behind-ours::current').querySelectorAll('.txt')).toHaveLength(0)

    // The positives, with their own words and their own control.
    expect(m.q('library-behind-home::stale').textContent).toContain(
      'Out of date. Rebuild to update.',
    )
    expect(m.q('library-rebuild-home::stale').textContent!.trim()).toBe('Rebuild')

    expect(m.q('library-behind-home::failed').textContent).toContain('Rebuild failed')
    expect(m.q('library-rebuild-home::failed').textContent!.trim()).toBe('Try again')

    // A rebuild in flight is the answer already happening: a line, a spinner, and no second press.
    const flight = m.q('library-behind-home::rebuilding')
    expect(flight.textContent).toContain('Rebuilding; showing the previous transcript')
    expect(flight.querySelectorAll('.bb-spinner')).toHaveLength(1)
    expect(m.all('library-rebuild-home::rebuilding')).toEqual([])
  })

  it('Rebuild is docked INSIDE the line that explains it, not in an action column (104)', async () => {
    const m = await open(page())
    const button = m.q('library-rebuild-home::stale')
    expect(button.closest('[data-cy="library-behind-home::stale"]')).not.toBeNull()
    expect(button.closest('.row-act')).toBeNull()
    // Docked means side by side, on one line — not stacked under the sentence.
    const line = m.q('library-behind-home::stale').getBoundingClientRect()
    const text = m.q('library-behind-home::stale').querySelector('.txt')!.getBoundingClientRect()
    expect(button.getBoundingClientRect().left).toBeGreaterThan(text.right - 1)
    expect(button.getBoundingClientRect().top).toBeGreaterThanOrEqual(line.top - 1)
  })

  it('the caution register is the real amber ramp, not a token that resolves to nothing (105)', async () => {
    const m = await open(page())
    const behind = m.q('library-behind-home::stale')
    const ink = parseColor(getComputedStyle(behind.querySelector('.txt')!).color)!

    /**
     * ⚠️ **Compared against `--text-soft`, which is what the removed bug ACTUALLY produced** (105
     * review). This first read the ROW's own `color`, which inherits `--text` from `.library` — so
     * reinstating `var(--warning, var(--text-soft))` still left the two unequal and this assertion
     * green, and only the warmth heuristic below was doing any work. The right comparison is the
     * fallback's own value, and the `rebuilding` row paints exactly it, one row away: its caution
     * is deliberately neutral `--text-soft`. If the amber ever collapses back to the fallback, the
     * two `.txt` inks become the same colour and this fires.
     */
    const neutral = parseColor(
      getComputedStyle(m.q('library-behind-home::rebuilding').querySelector('.txt')!).color,
    )!
    expect(ink.slice(0, 3)).not.toEqual(neutral.slice(0, 3))
    // Amber, specifically: warmer than it is cool, in a theme whose body ink is not.
    expect(ink[0]! - ink[2]!).toBeGreaterThan(20)
    // And the line is washed, so the sentence sits on something rather than floating.
    expect(paintedBackground(behind)).not.toEqual(paintedBackground(m.q('library-rows')))
  })
})
