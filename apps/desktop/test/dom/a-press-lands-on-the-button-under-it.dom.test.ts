import { scrollLines } from './scroll-lines'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, type Component } from 'vue'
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

async function aCardAtTheEnd(atTail: boolean) {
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
  const mounted = mount(Host, {}, { width: 900, height: 500 })
  await drawnReady()
  await settle()
  return mounted
}

async function scrolledUpFromTheCard() {
  const mounted = await aCardAtTheEnd(true)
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
