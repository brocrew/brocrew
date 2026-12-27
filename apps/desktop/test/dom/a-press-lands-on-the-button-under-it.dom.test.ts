import { scrollLines } from './scroll-lines'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, ref, type Component } from 'vue'
import TranscriptView from '../../src/renderer/src/components/TranscriptView.vue'
import { foldWindow } from '../../src/renderer/src/lib/transcript-window'
import type { PermissionItem, PermissionOutcome } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'
import { drawnReady } from './drawn'

/**
 * A pending card at the end of a transcript the reader has scrolled up. Scrolling back to it
 * brings the end into view, and Jump to latest goes away. Nothing on screen may move when it
 * does: Approve sits one button above Deny, so a press aimed at Deny would land on Approve.
 * Where the newest messages are not loaded, Jump to latest stays at the end and covers nothing.
 */

afterEach(unmountAll)

const card: PermissionItem & { at: number } = {
  kind: 'permission',
  id: 'item_card',
  request: {
    type: 'permission_request',
    id: 'req_card',
    kind: 'command',
    action: 'mcp__brobot__give_work',
    detail: 'mcp__brobot__give_work',
    scope: {
      cwd: '/work',
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny', 'cancel'] as PermissionOutcome[],
      underDisclosed: true,
    },
  } as PermissionItem['request'],
  outcome: null,
  note: null,
  refused: null,
  at: Date.now(),
}

const frame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()))

async function settle(): Promise<void> {
  await frame()
  await nextTick()
  await frame()
  await frame()
}

async function aCardAtTheEnd(atTail: boolean, width = 900) {
  const Host = defineComponent({
    name: 'PressHost',
    setup() {
      return () =>
        h(TranscriptView as Component, {
          items: [...foldWindow(scrollLines(1, 40)).items, card],
          atTail,
          jumpToLatest: async () => {},
        })
    },
  })
  const mounted = mount(Host, {}, { width, height: 500 })
  await drawnReady()
  await settle()
  return mounted
}

async function scrolledUpFromTheCard(width?: number) {
  const mounted = await aCardAtTheEnd(true, width)
  const box = mounted.q('transcript')
  expect(box.scrollTop, 'did not open at the end').toBeGreaterThan(0)
  box.scrollTop = 0
  await settle()
  expect(mounted.host.querySelector('[data-cy="jump-to-latest"]'), 'not scrolled up').not.toBeNull()
  const deny = mounted.host.querySelector<HTMLElement>('[data-cy="permission-deny"]')!
  return { host: mounted.host, box, deny }
}

/** Where `deny` is now, then what is under that same point once the page has settled. */
async function underThePointer(deny: HTMLElement) {
  const aimed = deny.getBoundingClientRect()
  const x = aimed.left + aimed.width / 2
  const y = aimed.top + aimed.height / 2
  await settle()
  const landed = document.elementFromPoint(x, y)?.closest('button') ?? null
  return {
    landed: landed?.dataset.cy ?? String(landed),
    moved: Math.round(deny.getBoundingClientRect().top - aimed.top),
  }
}

describe('a press on a card at the end of the transcript', () => {
  it('lands on Deny when Deny is scrolled into view', async () => {
    const { deny } = await scrolledUpFromTheCard()
    deny.scrollIntoView({ block: 'center' })
    expect(await underThePointer(deny)).toEqual({ landed: 'permission-deny', moved: 0 })
  })

  it('lands on Deny when the reader scrolls to the very end', async () => {
    const { box, deny } = await scrolledUpFromTheCard()
    box.scrollTop = box.scrollHeight
    expect(await underThePointer(deny)).toEqual({ landed: 'permission-deny', moved: 0 })
  })
})

describe('Jump to latest where the newest messages are not loaded', () => {
  it('leaves the end of the last row uncovered', async () => {
    const mounted = await aCardAtTheEnd(false)
    const jump = mounted.host.querySelector<HTMLElement>('[data-cy="jump-to-latest"]')
    expect(jump, 'Jump to latest is not shown').not.toBeNull()
    const last = mounted.host.querySelector<HTMLElement>('.entry[data-item="item_card"]')!
    const covered = last.getBoundingClientRect().bottom - jump!.getBoundingClientRect().top
    expect(covered, 'Jump to latest covers the last row').toBeLessThanOrEqual(0)
  })
})

describe('Jump to latest while the reader is scrolled up', () => {
  it('sits in the corner of the view, over no row, however narrow', async () => {
    const { host, box } = await scrolledUpFromTheCard(500)
    const view = box.getBoundingClientRect()
    const jump = host.querySelector('[data-cy="jump-to-latest"]')!.getBoundingClientRect()
    expect(view.bottom - jump.bottom, 'not at the bottom of the view').toBeLessThanOrEqual(8)
    const rows = [...host.querySelectorAll('.entry')].map((row) => row.getBoundingClientRect())
    expect(Math.max(...rows.map((row) => row.right))).toBeLessThanOrEqual(jump.left + 0.5)
    expect(box.scrollWidth - box.clientWidth, 'the view now slides sideways').toBe(0)
  })
})

describe('an answer to a card the reader had to scroll up to', () => {
  /** A press on Approve with `after` rows below the card. `taken` settles it and adds `more` rows. */
  async function pressed(after: number) {
    const outcome = ref<PermissionOutcome | null>(null)
    const later = ref(0)
    const rows = (from: number, count: number) => foldWindow(scrollLines(from, count)).items
    const Host = defineComponent({
      name: 'AnswerHost',
      setup: () => () =>
        h(TranscriptView as Component, {
          items: [
            ...rows(1, 40),
            { ...card, outcome: outcome.value },
            ...rows(41, after),
            ...rows(141, later.value),
          ],
          jumpToLatest: async () => {},
        }),
    })
    const mounted = mount(Host, {}, { width: 600, height: 430 })
    await drawnReady()
    await settle()
    const box = mounted.q('transcript')
    const left = () => box.scrollHeight - box.scrollTop - box.clientHeight
    const allow = mounted.q('permission-allow')
    allow.scrollIntoView({ block: 'end' })
    await settle()
    expect(left(), 'the end is in view at the press').toBeGreaterThan(40)
    allow.click()
    await settle()
    const write = async (more: number) => {
      later.value += more
      await settle()
    }
    const taken = async (more: number) => {
      outcome.value = 'allow'
      await write(more)
    }
    const height = async (px: number) => {
      mounted.host.style.height = `${px}px`
      await settle()
    }
    return { box, left, taken, write, height }
  }

  it.each([0, 5])('follows what comes next, %i rows arriving with it', async (more) => {
    const { left, taken, write } = await pressed(0)
    await taken(more)
    expect(left()).toBeLessThanOrEqual(1)
    await write(3)
    expect(left()).toBeLessThanOrEqual(1)
  })

  it('follows someone who moved down a little before the answer was taken', async () => {
    const { box, left, taken, write } = await pressed(0)
    box.scrollTop += 20
    await settle()
    expect(left()).toBeGreaterThan(0)
    await taken(0)
    await write(3)
    expect(left()).toBeLessThanOrEqual(1)
  })

  it('leaves someone reading further up where they are, also when the window grows to the end', async () => {
    const { box, left, taken, write, height } = await pressed(20)
    const was = box.scrollTop
    await taken(3)
    await write(3)
    expect(box.scrollTop).toBe(was)
    await height(430 + left() + 20)
    expect(left()).toBeLessThanOrEqual(1)
    await write(5)
    // The browser may shift the box a little by itself; a follow would take it to the end.
    expect(left()).toBeGreaterThan(200)
    await height(430)
    expect(left()).toBeGreaterThan(300)
  })

  it('leaves someone reading the rows that came before the answer was taken', async () => {
    const { box, left, taken, write } = await pressed(0)
    await write(20)
    box.scrollTop += left() / 2
    await settle()
    const was = box.scrollTop
    await taken(0)
    // The card above them folds up, and the browser keeps the row they read in its place.
    expect(left()).toBeGreaterThan(300)
    expect(box.scrollTop).toBeLessThanOrEqual(was)
    const then = box.scrollTop
    await write(5)
    expect(box.scrollTop).toBe(then)
  })

  it('leaves someone who scrolled up after the press, also when the window grows to the end', async () => {
    const { box, left, taken, write, height } = await pressed(0)
    box.scrollTop -= 300
    await settle()
    const was = box.scrollTop
    await taken(0)
    expect(box.scrollTop).toBe(was)
    await height(430 + left() + 20)
    expect(left()).toBeLessThanOrEqual(1)
    await write(5)
    await height(430)
    expect(left()).toBeGreaterThan(300)
  })
})
