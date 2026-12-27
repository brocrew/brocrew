import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import PermissionCard from '../../src/renderer/src/components/PermissionCard.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import type { PermissionItem, PermissionOutcome } from '../../src/renderer/src/lib/transcript'
import { conv, forestDrawn, viewOf } from './forest-fixture'
import { META, mount, permission, unmountAll } from './harness'

/**
 * With the keyboard alone, the focus is on something in view after a press that takes away what
 * it was on, and on a card of the graph wherever that card lies.
 */

afterEach(unmountAll)

describe('a permission card answered', () => {
  function card() {
    const outcome = ref<PermissionOutcome | null>(null)
    const request = permission('req_1') as unknown as PermissionItem['request']
    const Host = defineComponent({
      name: 'CardHost',
      setup: () => () =>
        h(PermissionCard, {
          item: {
            kind: 'permission',
            id: 'item_1',
            request,
            outcome: outcome.value,
            note: null,
            refused: null,
            at: Date.now(),
          },
          onDecide: () => {},
        } as never),
    })
    const m = mount(Host, {}, { width: 700 })
    const allow = () => m.host.querySelector<HTMLElement>('[data-permission-decision="allow"]')!
    return { m, outcome, allow }
  }

  it('from the keyboard leaves the focus on the line it folds to', async () => {
    const { m, outcome, allow } = card()
    allow().focus()
    await userEvent.keyboard('{Enter}')
    outcome.value = 'allow'
    await nextTick()
    await expect.poll(() => document.activeElement).toBe(m.q('permission-answered'))
  })

  it('with the mouse moves no focus', async () => {
    const { m, outcome, allow } = card()
    await userEvent.click(allow())
    outcome.value = 'allow'
    await nextTick()
    await nextTick()
    expect(document.activeElement).not.toBe(m.q('permission-answered'))
  })
})

it('a delete asked from the menu is asked from the button that opened it', async () => {
  let from: Element | null = null
  const m = mount(SessionHeader, {
    session: META,
    status: 'idle',
    facets: { doing: 'idle' },
    archive: async () => null,
    onDelete: () => (from = document.activeElement),
  })
  m.q('conversation-more').click()
  m.q('delete-conversation').focus()
  m.q('delete-conversation').click()
  await nextTick()
  expect(from).toBe(m.q('conversation-more'))
})

it('a card of the graph reached with Tab is brought into view', async () => {
  const chain = ['sess_a', 'sess_b', 'sess_c', 'sess_d', 'sess_e']
  const view = viewOf(chain.map((id, at) => conv(id, at === 0 ? null : chain[at - 1]!)))
  const m = mount(TeamForest, { view }, { width: 520, height: 500 })
  await forestDrawn()
  await forestDrawn()
  const cards = [...m.host.querySelectorAll<HTMLButtonElement>('[data-cy="forest-open"]')]
  const flow = m.host.querySelector('.vue-flow')!.getBoundingClientRect()
  const inView = (card: Element) => {
    const box = card.getBoundingClientRect()
    return box.left >= flow.left - 1 && box.right <= flow.right + 1
  }
  expect(
    cards.some((card) => !inView(card)),
    'every card fits: nothing to test',
  ).toBe(true)
  m.q('forest-fit').focus()
  for (let at = 0; at < cards.length; at += 1) {
    await userEvent.tab()
    await expect.poll(() => inView(document.activeElement!)).toBe(true)
  }
})
