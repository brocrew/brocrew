import type { PathsHere } from '../../src/renderer/src/composables/useMessagePaths'
import { found } from './message-path-world'
import { scrollLines, scrollMessage } from './scroll-lines'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import type { TranscriptItem } from '../../src/renderer/src/lib/transcript'
import type { RuntimeEventMessage } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'

/**
 * Where the reader is left in a transcript: at its newest line while they follow it, and on the
 * row they asked for when they jump to one. A picture is a row whose height is known only once
 * its file has loaded.
 */

const picture = vi.hoisted(() => ({ url: '' }))
vi.mock('../../src/shared/asset-url', async (load) => {
  const actual = await load<typeof import('../../src/shared/asset-url')>()
  return { ...actual, assetUrl: () => picture.url }
})

/** A plain 1200 × 900 PNG, so the row is as tall as its box allows once it has loaded. */
function aPicture(): string {
  const canvas = document.createElement('canvas')
  canvas.width = 1200
  canvas.height = 900
  const paint = canvas.getContext('2d')!
  paint.fillStyle = '#3a6ea5'
  paint.fillRect(0, 0, 1200, 900)
  return canvas.toDataURL('image/png')
}

const madeImage: TranscriptItem = {
  kind: 'image',
  id: 'image_1',
  imageId: 'ig_1',
  path: '/work/a-chart.png',
  prompt: 'a chart of the week',
} as TranscriptItem

const fromBottom = (box: HTMLElement): number => box.scrollHeight - box.scrollTop - box.clientHeight

async function loaded(host: HTMLElement): Promise<HTMLImageElement> {
  const img = host.querySelector<HTMLImageElement>('img.shot')
  expect(img, 'the picture was not drawn').not.toBeNull()
  if (!img!.complete)
    await new Promise((done) => img!.addEventListener('load', done, { once: true }))
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  expect(img!.naturalHeight, 'the picture never loaded').toBe(900)
  return img!
}

function transcript(held: RuntimeEventMessage[], extra: TranscriptItem[] = [], paths?: PathsHere) {
  const entries = ref(held)
  const added = ref(extra)
  const view = ref<{ focusItem: (id: string) => boolean } | null>(null)
  const Host = defineComponent({
    name: 'PlaceHost',
    setup() {
      return () =>
        h(TranscriptView as Component, {
          ref: view,
          items: [...foldWindow(entries.value).items, ...added.value],
          paths,
          atTail: true,
          jumpToLatest: async () => {},
        })
    },
  })
  const mounted = mount(Host, {}, { width: 900, height: 500 })
  return {
    box: () => mounted.q('transcript'),
    host: mounted.host,
    focus: (id: string) => view.value!.focusItem(id),
    say: () => {
      const last = entries.value[entries.value.length - 1]!.ordinal
      entries.value = [...entries.value, scrollMessage(last + 1)]
    },
    show: (item: TranscriptItem) => {
      added.value = [...added.value, item]
    },
    /** Keep only the first `count` lines, as when rows above the end fold away. */
    shrink: (count: number) => {
      entries.value = entries.value.slice(0, count)
    },
  }
}

afterEach(() => {
  unmountAll()
  picture.url = ''
})

describe('a picture at the end of the transcript', () => {
  it('opens at the newest line when the last row is a picture', async () => {
    picture.url = aPicture()
    const opened = transcript(scrollLines(1, 40), [madeImage])
    await nextTick()
    await loaded(opened.host)
    expect(
      fromBottom(opened.box()),
      'the picture pushed the newest line out of view',
    ).toBeLessThanOrEqual(1)
  })

  it('stays at the newest line when a picture arrives while the reader follows', async () => {
    picture.url = aPicture()
    const live = transcript(scrollLines(1, 40))
    await nextTick()
    expect(fromBottom(live.box()), 'the fixture did not start at the end').toBeLessThanOrEqual(1)
    live.show(madeImage)
    await nextTick()
    await nextTick()
    await loaded(live.host)
    expect(
      fromBottom(live.box()),
      'the picture pushed the newest line out of view',
    ).toBeLessThanOrEqual(1)
  })
})

const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()))

/**
 * Until a smooth scroll has stopped: a slow machine can still be moving after a second, and a
 * write during it is followed by the animation's last step.
 */
async function scrollStopped(box: HTMLElement): Promise<void> {
  let still = 0
  let last = box.scrollTop
  for (let tries = 0; still < 10 && tries < 600; tries++) {
    await frame()
    still = box.scrollTop === last ? still + 1 : 0
    last = box.scrollTop
  }
}

/**
 * Jump to the first row from the end, let `arrive` send a streamed line, and say where it landed.
 * `pinnedJustBefore` has a streamed line pin the box first, so its scroll event is still queued.
 */
async function jumpWhileStreaming(
  arrive: (box: HTMLElement) => Promise<boolean>,
  pinnedJustBefore = false,
) {
  const live = transcript(scrollLines(1, 60))
  await nextTick()
  const box = live.box()
  expect(fromBottom(box), 'the fixture did not start at the end').toBeLessThanOrEqual(1)
  if (pinnedJustBefore) {
    live.say()
    await nextTick()
    await nextTick()
    expect(fromBottom(box), 'the streamed line was not followed').toBeLessThanOrEqual(1)
  }
  const target = box.querySelector<HTMLElement>('.entry[data-item]')!
  expect(live.focus(target.dataset.item!)).toBe(true)
  expect(await arrive(box), 'the streamed line never arrived').toBe(true)
  live.say()
  await nextTick()
  await nextTick()
  await scrollStopped(box)
  const row = target.getBoundingClientRect()
  const seen = box.getBoundingClientRect()
  expect(
    row.bottom > seen.top && row.top < seen.bottom,
    `the row asked for is off screen; the box is ${fromBottom(box)}px from its end`,
  ).toBe(true)
}

describe('a jump to one row while a reply streams', () => {
  it('lands on the row even when the next streamed line arrives at once', async () => {
    await jumpWhileStreaming(async () => true)
  })

  it('lands on the row when the line arrives while the jump is still near the end', async () => {
    await jumpWhileStreaming(
      (box) =>
        new Promise<boolean>((done) => {
          const timer = setTimeout(() => finish(false), 2_000)
          const finish = (arrived: boolean) => {
            clearTimeout(timer)
            box.removeEventListener('scroll', onScroll)
            done(arrived)
          }
          // The jump's first scroll away from the end, whatever the platform's scroll speed.
          const onScroll = () => {
            if (fromBottom(box) >= 1) finish(true)
          }
          box.addEventListener('scroll', onScroll)
        }),
    )
  })

  it('lands on the row when the line before the jump was followed a moment earlier', async () => {
    await jumpWhileStreaming(async () => {
      await frame()
      return true
    }, true)
  })

  it('follows the next line after Jump to latest, even when the transcript got shorter', async () => {
    const live = transcript(scrollLines(1, 60))
    await nextTick()
    const box = live.box()
    const target = box.querySelector<HTMLElement>('.entry[data-item]')!
    expect(live.focus(target.dataset.item!)).toBe(true)
    await scrollStopped(box)
    expect(fromBottom(box), 'the jump never left the end').toBeGreaterThan(40)
    live.shrink(30)
    await nextTick()
    await nextTick()
    live.host.querySelector<HTMLElement>('[data-cy="jump-to-latest"]')!.click()
    await nextTick()
    await nextTick()
    await frame()
    await frame()
    expect(fromBottom(box), 'Jump to latest did not reach the end').toBeLessThanOrEqual(1)
    live.say()
    await nextTick()
    await nextTick()
    expect(
      fromBottom(box),
      'the next line after Jump to latest was not followed',
    ).toBeLessThanOrEqual(1)
  })
})

describe('a long message of the person', () => {
  const sentence = 'the quick brown fox jumps over the lazy dog. '
  const words = Array.from(
    { length: 80 },
    (_, at) => `Line ${String(at + 1)}: ${sentence.repeat(4)}`,
  ).join('\n')
  const asked = {
    sessionId: 'sess_1',
    ordinal: 1,
    at: 1_700_000_000_000,
    event: { type: 'user_turn', text: words },
  } as RuntimeEventMessage

  /** Where a line of the message stands, from the top of the box. */
  function lineAt(body: HTMLElement, box: HTMLElement, line: number): number {
    const all = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
    const start = `Line ${String(line)}:`
    while (all.nextNode()) {
      const from = all.currentNode.textContent!.indexOf(start)
      if (from === -1) continue
      const range = document.createRange()
      range.setStart(all.currentNode, from)
      range.setEnd(all.currentNode, from + start.length)
      return range.getBoundingClientRect().top - box.getBoundingClientRect().top
    }
    throw new Error(`${start} is not drawn`)
  }

  const paths: PathsHere = {
    sessionId: 'sess_1',
    words: { canOpen: true, fileManager: 'Finder', panel: false },
    known: found,
    ask: vi.fn(),
    press: async () => null,
    beside: () => false,
  }

  it.each(['', '/tmp/report.md'])('keeps the line in view on resize (%s)', async (path) => {
    const event = { type: 'user_turn' as const, text: path ? words + '\n' + path : words }
    const opened = transcript([{ ...asked, event }, ...scrollLines(2, 5)], [], paths)
    await nextTick()
    const box = opened.box()
    const body = opened.host.querySelector<HTMLElement>('[data-cy="user-message"]')!
    expect(body.querySelector('[data-cy="message-path"]') !== null).toBe(Boolean(path))
    await scrollStopped(box)
    box.scrollTop += lineAt(body, box, 40)
    await scrollStopped(box)
    const was = lineAt(body, box, 40)
    expect(Math.abs(was), 'line 40 is not at the top').toBeLessThanOrEqual(2)
    for (const width of [820, 700, 580, 460, 640, 900]) {
      opened.host.style.width = `${String(width)}px`
      await frame()
      await frame()
      const moved = Math.abs(lineAt(body, box, 40) - was)
      expect(moved, `at ${String(width)} px the line moved away`).toBeLessThanOrEqual(48)
    }
  })

  it('is copied as it was written', async () => {
    const original = `First line\n\n${words}\nRead W1.2 afterwards.\nLast line`
    const opened = transcript([{ ...asked, event: { type: 'user_turn', text: original } }])
    await nextTick()
    const body = opened.host.querySelector<HTMLElement>('[data-cy="user-message"]')!
    const marked = window.getSelection()!
    marked.selectAllChildren(body)
    expect(marked.toString()).toBe(original)
    marked.removeAllRanges()
  })
})
