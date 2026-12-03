import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick, shallowReactive } from 'vue'
import TeamWorkspace from '../../src/renderer/src/components/TeamWorkspace.vue'
import { conversationList } from '../../src/renderer/src/lib/conversation-list'
import { drawnReady } from './drawn'
import { mount, unmountAll } from './harness'
import { activity, identities, store, workerRows } from './parallel-workers-fixture'

/**
 * Team says what a conversation is doing in two places: on a row the shared list carries, and on a
 * live row the list does not carry. Both draw the same activity line on the row's hover.
 */

afterEach(() => {
  unmountAll()
  delete (window as { api?: unknown }).api
})

const settle = async (): Promise<void> => {
  await new Promise((done) => setTimeout(done, 0))
  await nextTick()
  await drawnReady()
}

async function team() {
  const rows = workerRows()
  const agents = identities(3)
  const running = activity(rows)
  const props = shallowReactive({
    agents,
    store,
    // The last live conversation is on no list, so Team draws it from what is being done alone.
    beingDone: {
      ...running,
      conversations: [
        ...running.conversations,
        { ...running.conversations[0]!, conversation: 'recipe-unlisted' },
      ],
    },
    conversations: conversationList({
      resumable: rows,
      unresumable: [],
      identities: agents.identities,
    }),
  })
  const m = mount(
    defineComponent(() => () => h(TeamWorkspace, props)),
    {},
    { width: 760, height: 1200 },
  )
  await settle()
  return m
}

describe('Team activity', () => {
  it('says a listed row’s activity and an unlisted row’s the same way', async () => {
    const m = await team()
    const read = (id: string) => ({
      title: m.q(`team-conversation-go-${id}`).title,
      row: m.q(`team-conversation-${id}`).textContent?.replace(/\s+/g, ' ').trim(),
    })
    expect(read('recipe-1')).toEqual({
      title:
        'W90.1 · Recipe\nMira · W90.1\nWorker: recipe-worker.\nactive\nNothing published · 1m ago\nbakery',
      row: 'W90.1 · Recipeactive',
    })
    expect(read('recipe-unlisted')).toEqual({
      title: 'Mira\nNothing published · 1m ago',
      row: 'Mira',
    })
  })
})
