import { afterEach, expect, it, vi } from 'vitest'
import { defineComponent, getCurrentInstance, h, nextTick, shallowRef, type AppConfig } from 'vue'
import TeamWorkspace from '../../src/renderer/src/components/TeamWorkspace.vue'
import { conversationList } from '../../src/renderer/src/lib/conversation-list'
import { mount, unmountAll } from './harness'
import { identities, store, workerRows } from './parallel-workers-fixture'

afterEach(() => {
  unmountAll()
  vi.restoreAllMocks()
  delete (window as { api?: unknown }).api
})

/** The Directory holds a row for every conversation, and agents change one row at a time. */
it('a change of one conversation draws its row and no other', async () => {
  const agents = identities()
  const listed = (state: 'active' | 'idle') =>
    conversationList({
      resumable: workerRows(3).map((row, at) =>
        at === 1 ? { ...row, state: { is: state } } : row,
      ),
      unresumable: [],
      identities: agents.identities,
    })
  const conversations = shallowRef(listed('active'))
  const app: { config?: AppConfig } = {}
  const view = mount(
    defineComponent({
      setup() {
        app.config = getCurrentInstance()!.appContext.config
        return () => h(TeamWorkspace, { agents, store, conversations: conversations.value })
      },
    }),
    {},
  )
  const row = () => view.q('team-conversation-recipe-2').textContent
  expect(row()).toContain('active')
  // Vue then measures each drawing of a component by its name.
  app.config!.performance = true
  const measured = vi.spyOn(performance, 'measure')
  const drawn = () =>
    measured.mock.calls.filter(([name]) => name.startsWith('<ConversationRow> render')).length

  conversations.value = listed('idle')
  await nextTick()
  expect(row()).not.toContain('active')
  expect(drawn()).toBe(1)

  conversations.value = listed('idle')
  await nextTick()
  expect(drawn(), 'a read in which nothing changed').toBe(1)
})
