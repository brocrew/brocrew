import { scrollLines as run } from './scroll-lines'
import { afterEach, describe, expect, it } from 'vitest'
import { paged } from './paged-transcript.fixture'
import { computed, defineComponent, h, nextTick, ref, type Component } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import { mount, unmountAll } from './harness'

/**
 * # 🔴 Paging back, in a box that really has layout (299 §2, from 297 findings 4 and 4b)
 *
 * ⛔ **`useOlderHistory` was imported by NO test in any project, and `test/dom/**` had no scroll
 * assertion on the transcript box at all.** 297: *"that absence is why it survived."* Everything
 * about paging back was pinned through `anchorAfterPrepend`, a pure function whose every fixture
 * number was hand-written for a prepend that inserts and deletes nothing.
 *
 * ## What this file drives, and what it models — said before any of it is read
 *
 * ⚑ **Real component, real Chromium, real scroll box.** `TranscriptView` mounts the composable, the
 * follow, the button and the rows; the items come out of the real {@link foldWindow}, so every row
 * carries the real `data-ordinal` the anchor keys on.
 *
 * ⚠️ **The RELEASE is modelled, and deliberately.** `prependPage` only releases above
 * `WINDOW_MAX_EVENTS` (5 000), and mounting five thousand entries into a headless browser to prove
 * a scroll offset is a test that measures the machine. That `prependPage` inserts at the top and
 * deletes from the bottom **in one patch** is already pinned, in event counts, by
 * `transcript-window.test.ts:107` — *"drops the NEWEST end when paging back past the cap, and leaves
 * the tail"*. What was never joined is that same patch reaching a container with layout, and that is
 * what these fixtures do: one `load` that prepends a page and drops the same number off the end.
 */

/** Where a row sits relative to the top of the VIEWPORT — what the reader actually sees. */
function seen(box: HTMLElement, row: HTMLElement): number {
  return row.getBoundingClientRect().top - box.getBoundingClientRect().top
}

function atBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= 40
}

afterEach(unmountAll)

describe('a prepend that also releases (299 §2, finding 4)', () => {
  it('🔴 keeps the reader on the same row, though the container barely changed height', async () => {
    const page = paged({ held: run(1_000, 60), insert: 20, release: 20 })
    await nextTick()

    const box = page.box()
    // Non-vacuity, three ways: the box scrolls, the rows carry ordinals, and the reader is in the
    // middle of the conversation rather than at either end of it.
    expect(
      box.scrollHeight,
      'the transcript does not overflow — nothing here measures',
    ).toBeGreaterThan(box.clientHeight + 200)
    expect(page.rows().length).toBe(60)
    // ⚠️ **Two fixture constraints, and both are load-bearing.** The scroll sits OUTSIDE the fetch
    // band (`shouldLoadOlder` fires at `scrollTop <= 400`) or the scroll itself starts a load and
    // every number below is measured against a DOM that is already moving — the band's own
    // behaviour is the third test. And the reader sits ABOVE what the release takes, which is where
    // a real reader is: `keep` is 3 750 of ~5 700 entries and the release comes off the newest end,
    // while the person is at the top of the window they just paged into. A fixture that deletes the
    // rows the reader is on measures the browser's scroll clamp instead of the anchor.
    box.scrollTop = 500
    box.dispatchEvent(new Event('scroll'))
    await nextTick()

    // The row the reader is looking at, identified by the ledger's own number for it.
    const anchor = page.rows().find((row) => seen(box, row) >= 0)!
    const ordinal = anchor.dataset['ordinal']!
    const wasAt = seen(box, anchor)
    const heightBefore = box.scrollHeight
    const topBefore = box.scrollTop

    await page.press()
    expect(page.loads(), 'the button did not load anything').toBe(1)
    const after = page.box()
    // ⚠️ **The condition that makes this the FINDING and not a re-test of the pure prepend.** The
    // container grew by A at the top and shrank by R at the bottom in one patch, so its total
    // height barely moved — and the old arithmetic is `scrollTop + (afterHeight − beforeHeight)`,
    // which is therefore ≈ `scrollTop`: no movement at all.
    expect(
      Math.abs(after.scrollHeight - heightBefore),
      'the fixture did not release — this is a pure prepend and proves nothing new',
    ).toBeLessThan(200)

    const moved = after.querySelector<HTMLElement>(`.entry[data-ordinal="${ordinal}"]`)
    expect(
      moved,
      'the row the reader was on is gone — the fixture released the wrong end',
    ).not.toBeNull()
    // 🔴 The reader is looking at the same words, in the same place on screen.
    expect(Math.abs(seen(after, moved!) - wasAt)).toBeLessThan(4)
    // …and that took a real move: had the anchor done nothing, `scrollTop` would be where it was.
    expect(after.scrollTop).toBeGreaterThan(topBefore + 200)
  })

  it('⚠️ a PURE prepend is unchanged — the case that was already right', async () => {
    // The complement, and the reason it matters: the fix must not be "always move by a lot". A
    // prepend with no release is what the hand-written numbers in `transcript-window.test.ts:261`
    // describe, and it still lands on the same row.
    const page = paged({ held: run(1_000, 60), insert: 40, release: 0 })
    await nextTick()
    const box = page.box()
    box.scrollTop = 500
    box.dispatchEvent(new Event('scroll'))
    await nextTick()
    const anchor = page.rows().find((row) => seen(box, row) >= 0)!
    const ordinal = anchor.dataset['ordinal']!
    const wasAt = seen(box, anchor)
    const heightBefore = box.scrollHeight

    await page.press()

    const after = page.box()
    expect(after.scrollHeight, 'nothing was inserted').toBeGreaterThan(heightBefore + 200)
    const moved = after.querySelector<HTMLElement>(`.entry[data-ordinal="${ordinal}"]`)!
    expect(Math.abs(seen(after, moved) - wasAt)).toBeLessThan(4)
  })

  it('⛔ the reader does not land back inside the fetch band — the self-feeding walk', async () => {
    // `LOAD_OLDER_THRESHOLD_PX` is 400, and a reader left at their old offset after a release is
    // still inside it: the next scroll event fetches again, and the view walks backwards through
    // the conversation on its own, one quadratic re-fold per page. That is the cost of the anchor
    // returning ≈ nothing, and it is why the assertion above is about MOVEMENT and not only about
    // the row.
    const page = paged({ held: run(1_000, 60), insert: 20, release: 20 })
    await nextTick()
    const box = page.box()
    // The SCROLL is the trigger here, not the button — this is the loop the runaway lives in.
    box.scrollTop = 120
    box.dispatchEvent(new Event('scroll'))
    await nextTick()
    await nextTick()
    await nextTick()
    expect(page.loads(), 'the band did not fire — there is no loop to be in').toBe(1)
    expect(page.box().scrollTop).toBeGreaterThan(400)
  })
})

describe('the follow, once a reader has paged back (299 §2, finding 4b)', () => {
  /**
   * ⚠️ **297 4b is REAL as a mechanism and I could not reproduce its consequence** — reported here
   * rather than in a response nobody reads next to the code.
   *
   * The mechanism is exactly as stated: `TranscriptView` hands one element to two composables and
   * both write `node.scrollTop` after their own `await nextTick()`, with nothing ordering them. What
   * does not follow is the harm. `stuck` is true only while the reader IS at the bottom, and the one
   * state where the button is clickable with `stuck` still true is a container whose content does
   * not fill it — where "the bottom" and "where the reader was" are the same place, because the
   * browser clamps `scrollTop` to `scrollHeight − clientHeight` either way. Measured: with the
   * follow left engaged and with it released, the resulting offset is identical.
   *
   * ⛔ **So the release is kept for what it DOES change**, which is the test below: after paging
   * back, a live message must not yank the reader to the newest line. That is the composable's own
   * stated purpose — *"stop the moment they scroll up to read something"* — and pressing Load
   * earlier is the plainest statement of that intent there is, arriving without a scroll.
   */
  it('🔴 a message arriving after Load earlier does not throw the reader to the newest line', async () => {
    const page = paged({ held: run(1_000, 3), insert: 40, release: 0, height: 900 })
    await nextTick()
    const box = page.box()
    // The state the finding needs: nothing has scrolled, and nothing CAN — the content does not
    // fill the box, so `stuck` has never had an opportunity to be released.
    expect(
      box.scrollHeight,
      'the fixture overflows — the follow could have been released by a scroll',
    ).toBeLessThanOrEqual(box.clientHeight + 40)

    await page.press()
    const paged_at = page.box().scrollTop
    expect(page.box().scrollHeight, 'the prepend did not make it scrollable').toBeGreaterThan(
      page.box().clientHeight + 200,
    )

    // A live message lands while the reader is reading history.
    await page.append()

    const after = page.box()
    expect(atBottom(after), 'a live event yanked a reader who had asked to go back').toBe(false)
    expect(Math.abs(after.scrollTop - paged_at), 'the view moved at all').toBeLessThan(4)
  })

  it('⚑ …and a transcript nobody paged back still follows its newest line', async () => {
    // The paired positive, and the one that catches "fix it by never following". The follow is
    // released by the GESTURE, not by the mount — a reader who has not asked for history still gets
    // the live behaviour the composable exists for.
    const page = paged({ held: run(1_000, 60), insert: 40, release: 0 })
    await nextTick()
    // ⚠️ **The mount does not scroll, and that is existing behaviour rather than part of this.**
    // `useStickToBottom` follows a CHANGE — the watcher fires on the signal, and nothing has
    // changed yet — so the first live message is what puts a fresh transcript on its newest line.
    await page.append()
    expect(atBottom(page.box()), 'a following transcript stopped following').toBe(true)
    await page.append()
    expect(atBottom(page.box()), 'and it goes on following').toBe(true)
  })
})

describe('going on below the last row of a window that let go of the newest end', () => {
  const frames = async (): Promise<void> => {
    for (let at = 0; at < 3; at += 1)
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
  }

  /** Rows 1000 to 1059 of a conversation that went on to 1099; each page adds 20 and lets go of 20. */
  function leftBehind() {
    const NEWEST = 1_099
    const from = ref(1_000)
    const to = ref(1_059)
    const left = ref(false)
    const items = computed(() => foldWindow(run(from.value, to.value - from.value + 1)).items)
    const Host = defineComponent({
      setup: () => () =>
        h(TranscriptView as Component, {
          items: items.value,
          atTail: !left.value || to.value >= NEWEST,
          jumpToLatest: async () => undefined,
          loadNewer: () => {
            from.value += 20
            to.value += 20
          },
        }),
    })
    const view = mount(Host, {}, { width: 900, height: 600 })
    return { to, left, box: () => view.q('transcript'), say: () => void (to.value += 1) }
  }

  it('keeps the reader on their row while they scroll down, then follows the newest', async () => {
    const page = leftBehind()
    await frames()
    const box = page.box()
    box.scrollTop -= 1_500
    page.left.value = true
    await frames()
    expect(page.to.value, 'nothing is added while they read further up').toBe(1_059)

    for (const newest of [1_079, 1_099]) {
      const end = box.scrollHeight - box.clientHeight
      const row = [...box.querySelectorAll<HTMLElement>('.entry[data-ordinal]')].at(-6)!
      const ordinal = row.dataset['ordinal']!
      box.scrollTop = end - 350
      const wasAt = seen(box, row)
      await frames()
      expect(page.to.value).toBe(newest)
      const now = box.querySelector<HTMLElement>(`.entry[data-ordinal="${ordinal}"]`)
      expect(now, 'the row they read is still there').not.toBeNull()
      expect(Math.abs(seen(box, now!) - wasAt)).toBeLessThan(2)
      expect(box.scrollHeight - box.scrollTop - box.clientHeight).toBeGreaterThan(400)
    }

    box.scrollTop = box.scrollHeight
    await frames()
    page.say()
    await frames()
    expect(box.scrollHeight - box.scrollTop - box.clientHeight).toBeLessThan(2)
  })

  it('adds nothing when a conversation is opened again at its old end', async () => {
    const page = leftBehind()
    page.left.value = true
    await frames()
    const box = page.box()
    box.dispatchEvent(new Event('scroll'))
    await frames()
    expect(atBottom(box)).toBe(true)
    expect(page.to.value).toBe(1_059)
  })
})
