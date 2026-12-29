import { afterEach, describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, ref } from 'vue'
import PermissionCard from '../../src/renderer/src/components/PermissionCard.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { useFocusThatStays } from '../../src/renderer/src/composables/useFocusThatStays'
import type { PermissionItem, PermissionOutcome } from '../../src/renderer/src/lib/transcript'
import { conv, forestDrawn, task, viewOf, withFiles } from './forest-fixture'
import { META, mount, permission, unmountAll } from './harness'

/**
 * With the keyboard alone, the focus is on something in view after a press that takes away what
 * it was on, and on a card of the graph wherever that card lies.
 */

afterEach(unmountAll)

describe('a permission card answered', () => {
  function card() {
    const outcome = ref<PermissionOutcome | null>(null)
    const sent = ref(false)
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
          // The queue's way of saying an answer is on its way.
          queueOutcomes: ['allow', 'deny'],
          queueSent: sent.value,
        } as never),
    })
    const m = mount(Host, {}, { width: 700 })
    const allow = () => m.host.querySelector<HTMLElement>('[data-permission-decision="allow"]')!
    return { m, outcome, allow, sent }
  }

  it('from the keyboard leaves the focus on the line it folds to', async () => {
    const { m, outcome, allow } = card()
    allow().focus()
    await userEvent.keyboard('{Enter}')
    outcome.value = 'allow'
    await nextTick()
    await expect.poll(() => document.activeElement).toBe(m.q('permission-answered'))
  })

  it('refused, gives the focus back to the button that sent it', async () => {
    const { allow, sent } = card()
    allow().focus()
    await userEvent.keyboard('{Enter}')
    sent.value = true
    await nextTick()
    ;(document.activeElement as HTMLElement | null)?.blur()
    sent.value = false
    await expect.poll(() => document.activeElement).toBe(allow())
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

const seenIn = (flow: Element, one: Element): boolean => {
  const view = flow.getBoundingClientRect()
  const box = one.getBoundingClientRect()
  const across = box.left >= view.left - 1 && box.right <= view.right + 1
  return across && box.top >= view.top - 1 && box.bottom <= view.bottom + 1
}

it('a card of the graph reached with Tab is brought into view', async () => {
  const chain = ['sess_a', 'sess_b', 'sess_c', 'sess_d', 'sess_e']
  const view = viewOf(chain.map((id, at) => conv(id, at === 0 ? null : chain[at - 1]!)))
  const m = mount(TeamForest, { view }, { width: 520, height: 500 })
  await forestDrawn()
  await forestDrawn()
  const cards = [...m.host.querySelectorAll<HTMLButtonElement>('[data-cy="forest-open"]')]
  const flow = m.host.querySelector('.vue-flow')!
  expect(
    cards.some((card) => !seenIn(flow, card)),
    'every card fits: nothing to test',
  ).toBe(true)
  m.q('forest-fit').focus()
  for (let at = 0; at < cards.length; at += 1) {
    await userEvent.tab()
    await expect.poll(() => seenIn(flow, document.activeElement!)).toBe(true)
  }
})

it('a file count at the foot of a card taller than the view is brought into view', async () => {
  const work = Array.from({ length: 30 }, (_, n) =>
    withFiles(
      task('sess_a', `work_${String(n)}`, `W1.${String(n)}`, `Piece ${String(n)}`, 'sess_a'),
      n === 29 ? 1 : undefined,
    ),
  )
  const m = mount(
    TeamForest,
    { view: viewOf([conv('sess_a', null), ...work]), countsFiles: true },
    { width: 600, height: 360 },
  )
  await forestDrawn()
  await forestDrawn()
  m.q('forest-more').focus()
  await userEvent.keyboard('{Enter}')
  await forestDrawn()
  const flow = m.host.querySelector('.vue-flow')!
  const count = m.q('forest-task-files')
  expect(seenIn(flow, count), 'the count is already in view: nothing to test').toBe(false)
  await userEvent.tab()
  expect(document.activeElement).toBe(count)
  await expect.poll(() => seenIn(flow, count)).toBe(true)
})

describe('a list whose answered row goes or changes', () => {
  function list(...ids: string[]) {
    const rows = ref(ids)
    const done = ref(new Set<string>())
    const approved: string[] = []
    const Host = defineComponent({
      name: 'ListHost',
      setup() {
        const root = ref<HTMLElement | null>(null)
        useFocusThatStays(() => root.value, '.one-card')
        const answer = (id: string) => {
          approved.push(id)
          rows.value = rows.value.filter((one) => one !== id)
        }
        const inside = (id: string) =>
          done.value.has(id)
            ? h('p', `${id} is done`)
            : [
                h('button', { 'data-row': id, onClick: () => answer(id) }, 'Approve'),
                h(
                  'button',
                  { 'data-done': id, onClick: () => (done.value = new Set([...done.value, id])) },
                  'Done',
                ),
              ]
        return () =>
          h('section', { ref: root }, [
            h('button', { role: 'tab', 'aria-selected': 'true' }, 'Approvals'),
            ...rows.value.map((id) =>
              h('div', { class: 'one-card', 'data-card': id, tabindex: -1, key: id }, inside(id)),
            ),
          ])
      },
    })
    const m = mount(Host, {})
    const at = (selector: string) => m.host.querySelector<HTMLElement>(selector)!
    return { at, rows, approved: () => approved }
  }

  async function press(one: HTMLElement): Promise<void> {
    one.focus()
    await userEvent.keyboard('{Enter}')
    await nextTick()
  }

  it('leaves the keyboard on the card now there, never on its Approve', async () => {
    const { at, approved } = list('a', 'b', 'c')
    await press(at('[data-row="b"]'))
    await expect.poll(() => document.activeElement).toBe(at('[data-card="c"]'))
    await userEvent.keyboard('{Enter}')
    expect(approved()).toEqual(['b'])
    await press(at('[data-row="c"]'))
    await expect.poll(() => document.activeElement).toBe(at('[data-card="a"]'))
    await press(at('[data-row="a"]'))
    await expect.poll(() => document.activeElement).toBe(at('[role="tab"]'))
  })

  it('leaves it on a card that stays with its buttons gone', async () => {
    const { at } = list('a', 'b')
    await press(at('[data-done="a"]'))
    await expect.poll(() => document.activeElement).toBe(at('[data-card="a"]'))
  })

  it('follows an answered card from its buttons to its row and then to the tab', async () => {
    const { at, rows, approved } = list('a')
    await press(at('[data-done="a"]'))
    await expect.poll(() => document.activeElement).toBe(at('[data-card="a"]'))
    rows.value = []
    await expect.poll(() => document.activeElement).toBe(at('[role="tab"]'))
    await userEvent.keyboard('{Enter}')
    expect(approved()).toEqual([])
  })

  it('leaves it on the card now there when one goes while the keys are on it', async () => {
    const { at, rows, approved } = list('a', 'b')
    at('[data-row="a"]').focus()
    await userEvent.keyboard('{Shift>}{/Shift}')
    rows.value = ['b']
    await expect.poll(() => document.activeElement).toBe(at('[data-card="b"]'))
    await userEvent.keyboard('{Enter}')
    expect(approved()).toEqual([])
  })

  it('moves no focus for the mouse', async () => {
    const { at } = list('a', 'b')
    await userEvent.click(at('[data-row="a"]'))
    await nextTick()
    await nextTick()
    expect(document.activeElement).not.toBe(at('[data-card="b"]'))
  })
})
