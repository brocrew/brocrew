import { scrollLines as run } from './scroll-lines'
import { afterEach, describe, expect, it } from 'vitest'
import { paged as pagedTranscript } from './paged-transcript.fixture'
import { nextTick, type Component } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/**
 * # 🔴 504 · the bottom he has to find, and the plate that is not live
 *
 * > ⚑ *"autoscroll to the bottom in a conversation."*
 * > ⚑ *"if we could use the avatar here and see the status of the agent in realtime (like we have
 * > in all other places) that would be cool."*
 *
 * ## ⛔ The brief's premise for the first one was wrong, and the measurement is why
 *
 * ⚠️ **`504` §3 says *"nothing sticks the transcript to the bottom today — no `stickToBottom`, no
 * `autoScroll`"*.** ⛔ `useStickToBottom.ts` has existed since `088`, `TranscriptView` mounts it,
 * `299` §2 ordered it against `useOlderHistory`, and `297` finding 3 keyed it per conversation. The
 * rule the brief asks to have argued is the rule that composable already implements.
 *
 * 🔴 **What was actually missing is the FIRST anchor.** The follow had one trigger — a `watch`, which
 * fires when its signal CHANGES — so a panel that mounted with its content already present was
 * never scrolled at all. ⚑ Measured here in real Chromium before the repair: **60 rows,
 * `scrollHeight` 3 875, `clientHeight` 500, `scrollTop` 0** — the reader is dropped 3 375px from
 * the bottom, at the first line.
 *
 * ⛔ **And that is the population a person opens.** `ConversationPane` keys `TranscriptView` by
 * `sessionId`, so switching conversations builds a fresh one over a full transcript, and a reopen
 * awaits `store.resume()` before it shows the record. ⚠️ A conversation that was mid-turn hid it,
 * because the first delta moves the signal — so the ones that looked right were the busy ones.
 *
 * ## ⚑ Why it does not fight `useOlderHistory`, asserted rather than argued
 *
 * ⚠️ **`299` §2's whole subject is that the two wanted OPPOSITE things.** §1.3 drives the real
 * *Load earlier messages* button on the real composable and measures that the reader does not move
 * to the bottom — the release path (`releaseFollow`) is what makes that true, and it is unchanged.
 *
 * ## ⛔ The plate half went with the project room
 *
 * ⚠️ **§2 measured the avatar and the reading's age on the project room's rows**, and D-016 deleted
 * the room — so its cases went with it. The plate itself is measured wherever it is still drawn.
 */

const fromBottom = (el: HTMLElement): number => el.scrollHeight - el.scrollTop - el.clientHeight

/** A transcript whose items are ALREADY THERE when the component is created. */
function opened(held: RuntimeEventMessage[], height = 500): Mounted {
  return mount(
    TranscriptView as Component,
    { items: foldWindow(held).items },
    { width: 900, height },
  )
}

/** …and one that can page backwards, so the two writers of `scrollTop` meet. */
const paged = (held: RuntimeEventMessage[]) =>
  pagedTranscript({ held, insert: 20, release: 0, height: 500 })

afterEach(unmountAll)

describe('§1 · the first anchor, and the rule it must not break', () => {
  /**
   * 🔴 **The defect, and it is a number.** ⛔ Before `504` this box read `scrollTop === 0` over a
   * `scrollHeight` of nearly 4 000 — the reader lands on the first line of a conversation they
   * opened to see the end of.
   *
   * ⚠️ **Three non-vacuity guards**: the box really overflows, the rows really rendered, and the
   * distance asserted is zero rather than merely small.
   */
  it('🔴 a conversation whose transcript is already there opens at its newest line', async () => {
    const view = opened(run(1, 60))
    await nextTick()
    const box = view.q('transcript')
    expect(box.scrollHeight, 'the box does not overflow — nothing here measures').toBeGreaterThan(
      box.clientHeight + 1_000,
    )
    expect(view.host.querySelectorAll('.entry[data-item]').length).toBe(60)
    expect(fromBottom(box), 'the reader was left above the newest line').toBe(0)
    expect(box.scrollTop, 'the box never scrolled at all').toBeGreaterThan(0)
  })

  /**
   * ⛔ **The rule, unchanged: a reader who has scrolled away is never moved.**
   *
   * ⚑ **This is the half the brief asked to have argued**, and it was already true — `stuck` is
   * released by the scroll and `504` adds no second writer that ignores it. ⚠️ The paired positive
   * is the same fixture with no scroll: the arriving line IS followed, so the negative is about a
   * difference and not about a follow that stopped working.
   */
  it('⛔ a reader who scrolled up stays put when a new line arrives, and one at the end follows', async () => {
    const away = paged(run(1_000, 60))
    await nextTick()
    const box = away.box()
    box.scrollTop = 600
    box.dispatchEvent(new Event('scroll'))
    await nextTick()
    await away.append()
    expect(away.box().scrollTop, 'the reader was yanked to the newest line').toBe(600)

    const following = paged(run(1_000, 60))
    await nextTick()
    await following.append()
    expect(fromBottom(following.box()), 'the follow stopped following').toBe(0)
  })

  /**
   * 🔴 **It does not fight `useOlderHistory`** — `299` §2's measured conflict, re-asked now that the
   * follow has a second trigger.
   *
   * ⛔ **The mount anchor puts the reader AT the bottom, which is `stuck === true`** — so without
   * `releaseFollow` the prepend's own signal change would fire the watcher and throw them back to
   * the newest line on the one gesture whose whole purpose is to go the other way. ⚑ That release
   * is unchanged and this is what proves `504` did not undo it.
   *
   * ⚠️ **The press is the real control on the real composable**, not a call to `loadOlder`.
   */
  it('🔴 asking for older messages is not undone by the anchor that just ran', async () => {
    const page = paged(run(1_000, 60))
    await nextTick()
    const box = page.box()
    expect(fromBottom(box), 'the fixture did not anchor, so there is no conflict to measure').toBe(
      0,
    )
    // ⚠️ **Scrolled to the fetch band by hand**, because the button is what this drives and the
    // reader has to be somewhere a person paging back would be.
    box.scrollTop = 0
    box.dispatchEvent(new Event('scroll'))
    await nextTick()
    await page.press()
    const after = page.box()
    expect(after.querySelectorAll('.entry[data-ordinal]').length).toBe(80)
    expect(
      fromBottom(after),
      'the prepend threw the reader to the newest line — the release is gone',
    ).toBeGreaterThan(1_000)
  })

  /**
   * ⚑ **A panel with nothing to scroll is not a panel that throws** — `106`'s shape applied to a
   * measurement: the anchor runs on every mount, including the ones where it can do nothing.
   */
  it('⚑ a transcript that does not overflow is left exactly where it is', async () => {
    const view = opened(run(1, 1), 800)
    await nextTick()
    const box = view.q('transcript')
    expect(box.scrollHeight).toBeLessThanOrEqual(box.clientHeight)
    expect(box.scrollTop).toBe(0)
  })
})

it('a reader back at the end is followed, also when a line lands before the browser says so', async () => {
  const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
  const page = paged(run(1_000, 60))
  // The first new line is short, so the end stays in view when it lands.
  const short = document.createElement('style')
  short.textContent =
    '.entry[data-ordinal="1060"] { height: 8px; min-height: 0; margin: 0; padding: 0; overflow: hidden }'
  page.view.host.append(short)
  await frame()
  const box = page.box()
  box.scrollTop -= 300
  await frame()
  await frame()
  const tall = box.scrollHeight
  box.scrollTop = tall
  await page.append()
  expect(box.scrollHeight - tall).toBeGreaterThan(0)
  expect(box.scrollHeight - tall).toBeLessThanOrEqual(40)
  await frame()
  await frame()
  await page.append()
  await page.append()
  expect(fromBottom(box)).toBe(0)
})

describe('the window changes size', () => {
  const frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done)))
  // The left menu folds and the side panel moves after the window, so the box changes in steps.
  const CHANGES: [string, [width: number, height: number][]][] = [
    [
      'narrower',
      [
        [700, 500],
        [520, 500],
        [420, 500],
      ],
    ],
    [
      'narrower and lower',
      [
        [700, 420],
        [520, 360],
        [420, 300],
      ],
    ],
    [
      'lower',
      [
        [900, 420],
        [900, 340],
        [900, 260],
      ],
    ],
    [
      'wider',
      [
        [1000, 500],
        [1100, 500],
        [1200, 500],
      ],
    ],
  ]
  async function resize(view: Mounted, steps: [width: number, height: number][]) {
    for (const [width, height] of steps) {
      view.host.style.width = `${width}px`
      view.host.style.height = `${height}px`
      await frame()
    }
    await frame()
    await frame()
  }

  it.each(CHANGES)('%s: a reader at the end stays there and still follows', async (_, steps) => {
    const page = paged(run(1_000, 60))
    await frame()
    expect(fromBottom(page.box())).toBe(0)
    await resize(page.view, steps)
    expect(fromBottom(page.box())).toBe(0)
    await page.append()
    expect(fromBottom(page.box())).toBe(0)
  })

  it.each(CHANGES)('%s: a reader who scrolled up keeps the row they read', async (_, steps) => {
    const page = paged(run(1_000, 60))
    await frame()
    const box = page.box()
    box.scrollTop = 1_000
    await frame()
    const top = () => box.getBoundingClientRect().top
    // The row at the top edge: it holds its place, and the rows below move as it wraps.
    const row = page.rows().find((one) => one.getBoundingClientRect().bottom > top())!
    const was = row.getBoundingClientRect().top - top()
    await resize(page.view, steps)
    await page.append()
    expect(Math.abs(row.getBoundingClientRect().top - top() - was)).toBeLessThanOrEqual(1)
    expect(fromBottom(box)).toBeGreaterThan(500)
  })

  // The browser moves a box up when it grows past its end or its text gets shorter, and says so before
  // or after the size is seen.
  it.each([
    ['before', true],
    ['after', false],
  ])(
    'taller and back: a reader a little way up is not taken to the end, the scroll told %s the size',
    async (_, laidOutAtOnce) => {
      const page = paged(run(1_000, 60))
      await frame()
      const box = page.box()
      box.scrollTop -= 300
      await frame()
      await frame()
      const setHeight = async (height: number): Promise<void> => {
        page.view.host.style.height = `${height}px`
        if (laidOutAtOnce) box.getBoundingClientRect()
        await frame()
        await frame()
      }
      await setHeight(900)
      const [other, last] = page.rows().slice(-2)
      other!.style.display = 'none'
      await frame()
      await frame()
      // The browser can move the box along when the text it holds on to is pushed down.
      last!.style.paddingBottom = '24px'
      if (fromBottom(box) <= 24) box.scrollTop = box.scrollHeight
      await frame()
      await frame()
      await page.append()
      // Back in small steps, as when the window's edge is dragged.
      for (let height = 870; height >= 500; height -= 37) await setHeight(height)
      await page.append()
      expect(fromBottom(box)).toBeGreaterThanOrEqual(300)
      box.scrollTop = box.scrollHeight
      await frame()
      await frame()
      await page.append()
      expect(fromBottom(box)).toBe(0)
    },
  )
})
