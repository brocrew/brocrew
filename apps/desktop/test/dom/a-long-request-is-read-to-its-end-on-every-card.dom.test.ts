import { afterEach, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import PermissionCard from '../../src/renderer/src/components/PermissionCard.vue'
import type { PermissionItem } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const letter = JSON.stringify({ to: 'Ines', text: 'The oven opens at seven. '.repeat(200) })

const item: PermissionItem & { at: number } = {
  kind: 'permission',
  id: 'item_letter',
  request: {
    type: 'permission_request',
    id: 'req_letter',
    kind: 'command',
    action: 'mcp__mail__send',
    detail: letter,
    scope: {
      cwd: '/work',
      paths: [],
      networkHosts: [],
      persistence: 'once',
      amendments: [],
      availableDecisions: ['allow', 'deny', 'cancel'],
      underDisclosed: false,
    },
  },
  outcome: null,
  note: null,
  refused: null,
  at: 1_700_000_000_000,
}

it.each([
  ['in the conversation', false, 900],
  ['under Waiting on you', true, 900],
  ['on a phone', true, 360],
])(
  'a long request %s wraps, scrolls down to its end and leaves the answers in view',
  (_, compact, width) => {
    const page = defineComponent({
      setup: () => () =>
        h('div', { style: `width: ${String(width)}px` }, h(PermissionCard, { item, compact })),
    })
    const view = mount(page, {}, { width, height: 700 })
    const block = view.q('permission-detail')
    expect(block.textContent).toBe(letter)
    expect(block.scrollWidth).toBeLessThanOrEqual(block.clientWidth + 1)
    expect(block.scrollHeight).toBeGreaterThan(block.clientHeight)
    block.scrollTop = block.scrollHeight
    expect(block.scrollTop + block.clientHeight).toBeGreaterThanOrEqual(block.scrollHeight - 1)
    if (compact) expect(block.clientHeight).toBeLessThan(140)
    const allow = view.q('permission-allow').getBoundingClientRect()
    expect(allow.top - block.getBoundingClientRect().bottom).toBeLessThan(200)
  },
)

it('under Waiting on you nothing is cut at the corners, where the card has no frame', () => {
  const page = defineComponent({
    setup: () => () =>
      h('div', { style: 'width: 400px' }, h(PermissionCard, { item, compact: true })),
  })
  const view = mount(page, {}, { width: 400, height: 700 })
  const card = view.q('permission-card')
  const { left, right, top, bottom } = card.getBoundingClientRect()
  // A point the rounding cuts away belongs to what is behind the card.
  for (const x of [left + 1, right - 1]) {
    for (const y of [top + 1, bottom - 1]) {
      expect(card.contains(document.elementFromPoint(x, y)), `${String(x)}, ${String(y)}`).toBe(
        true,
      )
    }
  }
})
