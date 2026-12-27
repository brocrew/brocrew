import { inertDesktop, inertRuntime } from '../lib/inert-window-api'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import AgentState from '../../src/renderer/src/components/AgentState.vue'
import ConversationTitleEditor from '../../src/renderer/src/components/ConversationTitleEditor.vue'
import ConversationStarButton from '../../src/renderer/src/components/ConversationStarButton.vue'
import SessionHeader from '../../src/renderer/src/components/SessionHeader.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import SubAgentEntry from '../../src/renderer/src/components/SubAgentEntry.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import { provideConversationStars } from '../../src/renderer/src/composables/useConversationStars'
import { conv, forestDrawn, viewOf } from './forest-fixture'
import { META, mount, unmountAll } from './harness'
import { memoryStorage } from './memory-storage'
import { workerRows } from './parallel-workers-fixture'

/**
 * What a screen reader is told in the window: which conversation a card, a line or a star is, what
 * a control is for where only a mark is drawn, and each name once.
 */

afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

const named = (el: Element): string | null => el.getAttribute('aria-label')

describe('the graph', () => {
  const said = new Map(
    [
      ['sess_boss', 'W1 · Bakery website'],
      ['sess_ana', 'W2 · Landing page'],
    ].map(([id, title]) => [
      id!,
      { facets: { doing: 'idle' as const }, word: 'idle', title: title! },
    ]),
  )

  async function drawn(words: string[] = []) {
    const worded = new Map(
      [...said].map(([id, one], at) => [id, { ...one, word: words[at] ?? one.word }]),
    )
    const view = viewOf([conv('sess_boss', null), conv('sess_ana', 'sess_boss')], [], worded)
    const m = mount(TeamForest, { view }, { width: 1100, height: 700 })
    await forestDrawn()
    await forestDrawn()
    return m
  }

  it('says which conversation each card is', async () => {
    const m = await drawn()
    const cards = [...m.host.querySelectorAll('[data-cy="forest-open"]')].map(named)
    expect(cards).toEqual([
      expect.stringMatching(/^W1 · Bakery website, .*idle$/),
      expect.stringMatching(/^W2 · Landing page, .*idle$/),
    ])
  })

  it('says a card’s state once, however the word is written', async () => {
    const card = (await drawn(['Idle', 'Idle'])).q('forest-open')
    expect(named(card)!.match(/idle/gi)).toHaveLength(1)
  })

  it('says which two a line joins, and no identifier', async () => {
    const m = await drawn()
    expect(named(m.host.querySelector('.vue-flow__edge')!)).toBe(
      'W1 · Bakery website called W2 · Landing page',
    )
  })

  it('says what its zoom buttons do', async () => {
    const m = await drawn()
    expect([m.q('forest-zoom-out'), m.q('forest-zoom-in')].map(named)).toEqual([
      'Zoom out',
      'Zoom in',
    ])
  })
})

describe('the left menu', () => {
  async function folded(partial = false) {
    vi.stubGlobal('localStorage', memoryStorage())
    const row = {
      ...workerRows(1)[0]!,
      sessionId: 'person-1',
      profileId: 'brobot',
      worker: undefined,
      state: { is: 'idle' as const },
      named: { label: 'W1', title: 'Bakery website' },
      updatedAt: Date.now(),
    }
    vi.stubGlobal('api', {
      ...inertDesktop,
      runtime: {
        ...inertRuntime,
        providerCatalogue: async () => PROVIDER_DESCRIPTORS,
        listConversations: async () => ({
          resumable: [row],
          unresumable: [],
          published: {
            epoch: { run: 'folded', n: 0 },
            seq: 1,
            covers: { population: 'listing', complete: true },
          },
        }),
      },
    })
    const m = mount(
      SideRail,
      {
        open: [],
        activeId: null,
        place: null,
        collapsed: true,
        needsYou: 2,
        needsYouPartial: partial,
      },
      { width: 70, height: 900 },
    )
    await expect.poll(() => m.all('rail-toggle-brobot').length).toBe(1)
    return m
  }

  it('folded, keeps the words of what it draws as a mark', async () => {
    const m = await folded()
    expect(named(m.q('rail-waiting'))).toBe('Waiting on you 2')
    expect(named(m.q('rail-toggle-brobot'))).toMatch(/^BroBot 1$/)
    expect(named(m.q('command-palette'))).toBe('Command palette')
    expect(m.q('rail-waiting').getAttribute('aria-description')).toBeNull()
  })

  it('folded, says when the waiting count may be incomplete', async () => {
    const m = await folded(true)
    expect(m.q('rail-waiting').getAttribute('aria-description')).toBe(
      'Count may be incomplete or old.',
    )
  })
})

describe('a conversation', () => {
  it('names the star after it', async () => {
    const Host = defineComponent({
      name: 'StarHost',
      setup() {
        const stars = provideConversationStars({ listStarredConversations: async () => [] })
        void stars.refresh()
        return () => h(ConversationStarButton, { target: 's', name: 'Landing page' })
      },
    })
    const m = mount(Host, {})
    await expect.poll(() => m.all('conversation-star').length).toBe(1)
    expect(named(m.q('conversation-star'))).toBe('Star Landing page')
  })

  it('says only the state where the header writes the name', () => {
    const m = mount(SessionHeader, { session: META, status: 'idle', facets: { doing: 'idle' } })
    expect(named(m.q('agent-state'))).toBe('idle')
  })

  it('says only the state on a helper’s row, whose kind is written beside it', () => {
    const card = {
      agentId: 'agent-1',
      kind: 'Explore',
      running: false,
      outcome: 'completed' as const,
      body: [],
    }
    const m = mount(SubAgentEntry, { card: card as never })
    expect(named(m.q('agent-state'))).not.toContain('Explore')
    expect(m.q('subagent-kind').textContent).toBe('Explore')
  })

  it('has its title for a heading, with renaming a button on it', () => {
    const m = mount(ConversationTitleEditor, {
      session: { sessionId: 's', cwd: '/work' },
      title: 'Landing page',
      task: null,
      taskTitle: null,
      identity: null,
      rename: async () => ({ ok: true }) as never,
    })
    expect(named(m.q('conversation-title'))).toBe('Landing page')
    expect(named(m.q('conversation-title-rename'))).toBe('Rename Landing page')
  })

  it('says an agent’s name once where it is written beside the picture', () => {
    const alone = mount(AgentState, { size: 'compact', doing: 'idle', label: 'BroBot' })
    expect(named(alone.q('agent-state'))).toBe('BroBot — idle')
    const beside = mount(AgentState, {
      size: 'compact',
      doing: 'idle',
      label: 'BroBot',
      nameBeside: true,
    })
    expect(named(beside.q('agent-state'))).toBe('idle')
  })
})
