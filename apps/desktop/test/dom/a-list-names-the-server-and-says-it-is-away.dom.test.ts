import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import ConversationRow from '../../src/renderer/src/components/ConversationRow.vue'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import TeamForest from '../../src/renderer/src/components/TeamForest.vue'
import TeamWorkspace from '../../src/renderer/src/components/TeamWorkspace.vue'
import { applyTheme } from '../../src/renderer/src/lib/apply-theme'
import { conversationList } from '../../src/renderer/src/lib/conversation-list'
import { resolveTheme, type Theme } from '../../src/shared/themes/theme'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import CREW_NIGHT from '../../resources/themes/crew-night/theme.json'
import { inertDesktop } from '../lib/inert-window-api'
import { listingOf } from '../lib/listing-of'
import { shippedDefined } from '../themes/fixtures'
import { drawnReady } from './drawn'
import { conv, forestDrawn, viewOf } from './forest-fixture'
import { mount, unmountAll } from './harness'
import { identities, store, workerRows } from './parallel-workers-fixture'

const SERVER = 'Build server Frankfurt am Main'

beforeEach(() => applyTheme(resolveTheme(CREW_NIGHT as Theme, shippedDefined())))
afterEach(() => {
  unmountAll()
  applyTheme(null)
  Reflect.deleteProperty(window, 'api')
})

const row = (sessionId: string, over: Partial<ResumableSessionInfo>): ResumableSessionInfo => ({
  ...workerRows(1)[0]!,
  sessionId,
  provider: 'claude',
  profileId: 'brobot',
  worker: undefined,
  state: { is: 'active' },
  running: 'unwatched',
  named: { label: 'W5', title: 'Why does the checkout page take so long?' },
  cwd: '/srv/shop',
  ...over,
})
const AWAY = { server: SERVER, state: { is: 'disconnected' } } as const

/** The window's list answers `rows`. */
function lists(rows: ResumableSessionInfo[]): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      ...inertDesktop,
      runtime: {
        providerCatalogue: async () => PROVIDER_DESCRIPTORS,
        listResumable: async () => rows,
        listUnresumable: async () => [],
        listConversations: listingOf(
          async () => rows,
          async () => [],
        ),
      },
    },
  })
}

function mountServerRail() {
  const m = mount(SideRail, { open: [], activeId: null, place: null }, { width: 251.68 })
  // The app grid gives the rail its column width. Fill the harness flex box the same way.
  ;(m.host.firstElementChild as HTMLElement).style.flex = '1'
  return m
}

/** Whether nothing that clips it, up to its line, cuts `part`. */
function whole(part: HTMLElement): boolean {
  const { left, right, width } = part.getBoundingClientRect()
  const line = part.closest('small')!
  for (let box = part.parentElement!; ; box = box.parentElement!) {
    const clips = getComputedStyle(box).overflowX !== 'visible'
    const edge = box.getBoundingClientRect()
    if (clips && (left < edge.left - 1 || right > edge.right + 1)) return false
    if (box === line) return width > 0
  }
}

it('names the server in the list and says it is disconnected', async () => {
  const rows = [
    row('there', AWAY),
    row('here', { state: { is: 'idle' } }),
    row('worker', { ...AWAY, profileId: 'designer' }),
    row('named', {
      ...AWAY,
      profileId: 'designer',
      called: {
        conversation: 'named',
        address: 'W5.1',
        title: 'Draw the new checkout',
        profileFallback: false,
        author: null,
      },
    }),
  ]
  lists(rows)
  // The shipped rail width.
  const m = mountServerRail()
  await expect.poll(() => m.all('open-session-there').length).toBe(1)
  for (const id of ['there', 'worker', 'named']) {
    const shown = m.q(`open-session-${id}`)
    const word = [...shown.querySelectorAll<HTMLElement>('small span')].find(
      (one) => one.childElementCount === 0 && one.textContent === 'disconnected',
    )
    expect(shown.textContent).toContain(SERVER)
    expect(word, `${id} does not say disconnected`).toBeDefined()
    // On BroBot's own row the server keeps its half and the state may be cut; the whole line is
    // on the hover.
    if (id !== 'there') expect(whole(word!), `${id} cuts disconnected`).toBe(true)
    expect(word!.closest('small')!.title).toContain('disconnected')
  }
  const here = m.q('open-session-here')
  await vi.waitFor(() => expect(here.textContent).toContain('Claude · idle'))
  expect(here.textContent).not.toContain(SERVER)
})

it.each([
  ['Claude box', true],
  [SERVER, false],
])('keeps the server %s beside a long wait, which ends in "…"', async (server, all) => {
  const waiting = { is: 'waiting-on-an-answer', from: 'BroBot (the owner of W2)' } as const
  const rows = [
    row('waits', { server, state: waiting }),
    row('works', { server, state: { is: 'active' } }),
    row('rests', { server, state: { is: 'idle' } }),
    row('waits-here', { state: waiting }),
  ]
  lists(rows)
  // The narrowest the menu gets before it folds to its icons.
  const m = mountServerRail()
  await expect.poll(() => m.all('open-session-waits').length).toBe(1)
  await drawnReady()
  const part = (id: string, name: string) =>
    m.q(`open-session-${id}`).querySelector<HTMLElement>(`[data-part='${name}']`)!
  const cut = (box: HTMLElement) => box.scrollWidth > box.clientWidth
  const inLine = (box: HTMLElement) =>
    box.getBoundingClientRect().right <= box.closest('small')!.getBoundingClientRect().right + 0.5

  const name = part('waits', 'provider')
  const wait = part('waits', 'word')
  expect(name.textContent).toBe(server)
  expect(name.clientWidth).toBeGreaterThan(40)
  expect(cut(name)).toBe(!all)
  expect(wait.clientWidth).toBeGreaterThan(40)
  expect(cut(wait) && inLine(wait)).toBe(true)
  for (const box of [name, wait]) expect(getComputedStyle(box).textOverflow).toBe('ellipsis')
  // A short state is whole, whatever the server is called.
  for (const id of ['works', 'rests']) {
    expect(cut(part(id, 'word')), id).toBe(false)
    expect(inLine(part(id, 'word')), id).toBe(true)
    expect(part(id, 'provider').clientWidth, id).toBeGreaterThan(40)
  }
  const here = m.q('open-session-waits-here').querySelector<HTMLElement>('small')!
  expect(here.textContent).toMatch(/^Claude · waiting on/)
  expect(cut(here) && getComputedStyle(here).textOverflow === 'ellipsis').toBe(true)
})

it.each([
  ['a short state is cut before the server’s name', 'Build box', 'disconnected', undefined, 130],
  [
    '“needs you” stays readable beside a long name',
    SERVER,
    'needs you: permission',
    'waiting',
    190,
  ],
  ['“needs you” of no kind stays readable too', SERVER, 'needs you', 'waiting', 150],
] as const)('%s', async (_, server, word, standing, width) => {
  // As the menu draws it: the row's parts in a line of their own, under the title.
  const held = h(ConversationRow, {
    layout: 'contents',
    idPrefix: 'one',
    row: {
      id: 'one',
      facets: null,
      plateLabel: 'Ada',
      head: 'brobot',
      title: 'Which flour keeps longest?',
      status: { server, word, ...(standing ? { standing } : {}), place: 'bakery' },
    },
  })
  const m = mount(() => h('div', { style: { width: `${width}px` } }, [held]), {}, { width })
  await drawnReady()
  const part = (name: string) => m.host.querySelector<HTMLElement>(`[data-part='${name}']`)!
  const cut = (box: HTMLElement) => box.scrollWidth > box.clientWidth
  if (standing === undefined) {
    expect([cut(part('provider')), cut(part('word'))]).toEqual([false, true])
  } else {
    // Whatever is cut after them, the words “needs you” are drawn.
    const said = part('word').querySelector('span')!.firstChild!
    const needsYou = document.createRange()
    needsYou.setStart(said, 0)
    needsYou.setEnd(said, 'needs you'.length)
    expect(needsYou.getBoundingClientRect().right).toBeLessThanOrEqual(
      part('word').getBoundingClientRect().right + 0.5,
    )
    expect(cut(part('provider'))).toBe(true)
  }
  expect(m.host.querySelector('small')!.title).toBe(`${server} · ${word} · bakery`)
})

it('keeps an agent’s name whole before its server, and cuts the words after the state', async () => {
  const m = mount(
    ConversationRow,
    {
      form: 'compact',
      idPrefix: 'found',
      row: {
        id: 'found',
        facets: null,
        plateLabel: 'Recipe researcher',
        head: 'plain',
        title: 'Which flour keeps longest?',
        status: {
          profile: 'Recipe researcher',
          server: 'Claude box',
          word: 'idle',
          tail: ['Find out which flour keeps longest in a warm kitchen. '.repeat(6)],
        },
      },
    },
    { width: 420 },
  )
  await drawnReady()
  const cut = (part: string) => {
    const box = m.host.querySelector<HTMLElement>(`[data-part='${part}']`)!
    return box.scrollWidth > box.clientWidth
  }
  expect(['profile', 'provider', 'word', 'tail-0'].map(cut)).toEqual([false, false, false, true])
})

it.each([
  ['W8.2468.135.7913.204', 'Claude box', true, false],
  ['W8.2468.135.7913.204', SERVER, true, true],
  ['W2', 'Claude box', false, false],
])(
  'shows where %s runs beside its address, on %s',
  async (address, server, addressCut, serverCut) => {
    const called = { address, title: 'Weigh the flour', profileFallback: false, author: null }
    const rows = [
      row('there', { profileId: 'designer', server, called: { ...called, conversation: 'there' } }),
      row('here', { profileId: 'designer', called: { ...called, conversation: 'here' } }),
    ]
    lists(rows)
    const m = mountServerRail()
    await expect.poll(() => m.all('rail-address-there').length).toBe(1)
    await drawnReady()
    const cut = (box: HTMLElement) => box.scrollWidth > box.clientWidth
    const there = m.q('rail-address-there')
    const line = there.closest('small')!
    const place = line.querySelector<HTMLElement>('.address-place')!
    expect(line.textContent?.trim()).toBe(`${address} · ${server}`)
    expect([cut(there), cut(place)]).toEqual([addressCut, serverCut])
    for (const box of [there, place]) {
      expect(getComputedStyle(box).textOverflow).toBe('ellipsis')
      expect(box.clientWidth).toBeGreaterThan(15)
      expect(box.getBoundingClientRect().right).toBeLessThanOrEqual(
        line.getBoundingClientRect().right + 0.5,
      )
    }
    expect(line.title).toBe(`${address} · ${server}`)
    // On this computer the address is whole, one line high like the other.
    const here = m.q('rail-address-here')
    const lineHere = here.closest('small')!
    expect(here.getBoundingClientRect().right).toBeLessThanOrEqual(
      lineHere.getBoundingClientRect().right + 0.5,
    )
    expect(line.offsetHeight).toBe(lineHere.offsetHeight)
  },
)

it.each([
  [135, false],
  [320, true],
])('at %i px, who named it is drawn whole or not at all: %s', async (width, drawn) => {
  const held = h(ConversationRow, {
    layout: 'contents',
    idPrefix: 'one',
    row: {
      id: 'one',
      facets: null,
      plateLabel: 'Ada',
      head: 'plain',
      canonical: true,
      title: 'Weigh the flour',
      status: { profile: 'Ada', word: 'idle' },
      address: 'W14.62.3',
      addressServer: 'Claude box',
      namedByYou: true,
    },
  })
  // As in the menu, the row has all of its width whatever it says.
  const m = mount(() => h('div', { style: { width: `${width}px` } }, [held]), {}, { width })
  await drawnReady()
  const line = m.host.querySelector<HTMLElement>('.row-address')!
  const named = line.lastElementChild!.getBoundingClientRect()
  expect(line.lastElementChild!.textContent).toBe(' · Named by you')
  expect(named.top < line.getBoundingClientRect().bottom - 1).toBe(drawn)
  expect(line.title).toBe('W14.62.3 · Claude box · Named by you')
})

it('names it on a card of the graph, whose agent rests', async () => {
  const said = {
    facets: { doing: 'idle', disconnected: true },
    word: 'disconnected',
    server: SERVER,
  } as const
  const view = viewOf([conv('there', null)], null, new Map([['there', said]]))
  const m = mount(TeamForest, { view })
  await forestDrawn()
  await forestDrawn()
  const card = m.q('forest-row-there')
  expect(card.textContent).toContain(SERVER)
  expect(m.q('forest-says').textContent).toBe('disconnected')
  expect(card.querySelector('[aria-label*="disconnected"]')).not.toBeNull()
  // The name and the state have a line each, with no dot between them.
  const top = (one: string) => card.querySelector(one)!.getBoundingClientRect().top
  expect(top('.rail-standing-word')).toBeGreaterThan(top('.rail-standing-server') + 5)
  expect(card.querySelector<HTMLElement>('.rail-standing-separator')!.offsetWidth).toBe(0)
})

it('names it beside each conversation on the Team page', async () => {
  const rows = [row('there', { ...AWAY, profileId: 'recipe-worker' })]
  const m = mount(
    TeamWorkspace,
    {
      agents: identities(1),
      store,
      beingDone: null,
      conversations: conversationList({
        resumable: rows,
        unresumable: [],
        identities: identities().identities,
      }),
    },
    { width: 760, height: 1200 },
  )
  await expect.poll(() => m.all('team-conversation-there').length).toBe(1)
  expect(m.q('team-conversation-there').textContent).toContain(`${SERVER} · disconnected`)
})
