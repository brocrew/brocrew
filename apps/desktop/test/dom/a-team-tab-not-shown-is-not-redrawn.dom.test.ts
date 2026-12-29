import { afterEach, expect, it } from 'vitest'
import { defineComponent, h, nextTick, shallowRef } from 'vue'
import TeamWorkspace from '../../src/renderer/src/components/TeamWorkspace.vue'
import {
  conversationList,
  type ListedConversation,
} from '../../src/renderer/src/lib/conversation-list'
import { conv, forestDrawn, viewOf } from './forest-fixture'
import { mount, unmountAll } from './harness'
import { identities, store, workerRows } from './parallel-workers-fixture'

afterEach(() => {
  unmountAll()
  delete (window as { api?: unknown }).api
})

/**
 * The Directory lists every conversation in the workspace, and the list changes with each agent's
 * state. While another tab is shown the Directory reads none of it, and it comes back as it was
 * left, with what changed since.
 */
it('the Directory does no work behind another tab, and comes back as it was, up to date', async () => {
  const agents = identities()
  let reads = 0
  const listed = (title: string): readonly ListedConversation[] => {
    const rows = [
      ...conversationList({
        resumable: workerRows(12).map((row) => ({ ...row, named: { label: 'W90.1', title } })),
        unresumable: [],
        identities: agents.identities,
      }),
    ]
    const filter = rows.filter.bind(rows)
    rows.filter = ((...args: Parameters<typeof filter>) => {
      reads += 1
      return filter(...args)
    }) as typeof rows.filter
    return rows
  }
  const conversations = shallowRef(listed('Bread prices'))
  const view = mount(
    defineComponent({
      setup: () => () => h(TeamWorkspace, { agents, store, conversations: conversations.value }),
    }),
    {},
  )
  const row = () => view.q('team-conversation-go-recipe-1').textContent
  const search = () => view.q('team-controls').querySelector('input')!
  expect(row()).toContain('Bread prices')
  expect(reads).toBeGreaterThan(0)
  view.q('team-more-recipe-worker').click()
  search().value = 'mira'
  search().dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  view.q('team-shelf-recipe-worker').scrollTop = 60

  view.q('team-tab-forest').click()
  await nextTick()
  reads = 0
  conversations.value = listed('Cake prices')
  await nextTick()
  expect(reads).toBe(0)

  view.q('team-tab-roster').click()
  await nextTick()
  expect(row()).toContain('Cake prices')
  expect(search().value).toBe('mira')
  expect(view.q('team-more-recipe-worker').closest('details')!.open).toBe(true)
  expect(view.q('team-shelf-recipe-worker').scrollTop).toBe(60)
})

it('a graph read earlier is not drawn behind the Directory, and is there once its tab is shown', async () => {
  const forest = viewOf([conv('sess_ada', null), conv('sess_ana', 'sess_ada')])
  const view = mount(TeamWorkspace, { agents: identities(), store, forest })
  await forestDrawn()
  expect(view.host.querySelectorAll('.vue-flow__node')).toHaveLength(0)
  view.q('team-tab-forest').click()
  await forestDrawn()
  expect(view.host.querySelectorAll('.vue-flow__node')).toHaveLength(2)
})
