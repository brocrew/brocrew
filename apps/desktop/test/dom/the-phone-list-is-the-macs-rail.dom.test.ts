import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defineComponent, h, onMounted } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import PhoneBrowser from '../../src/renderer/src/phone/PhoneBrowser.vue'
import { provideConversationStars } from '../../src/renderer/src/composables/useConversationStars'
import { createSessionStore } from '../../src/renderer/src/lib/session-store'
import type { SessionRecord } from '../../src/renderer/src/lib/session-record'
import type { ClientSessionApi } from '../../src/shared/client-session-api'
import { OPEN_IN_ANOTHER_WINDOW } from '../../src/renderer/src/lib/taking-over'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { AgentState } from '../../src/shared/agent-state-contracts'
import type {
  ConversationIdentity,
  ConversationIdentityBatchInput,
} from '../../src/shared/conversation-title'
import type { ListingAnswer, RecentConversation } from '../../src/shared/listing-published'
import type { AgentIdentities, ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { phoneStarredEntry } from '../helpers/phone-starred-entry'
import { createdSession } from '../lib/created-session'
import { inertDesktop, inertRuntime } from '../lib/inert-window-api'
import { mount, unmountAll } from './harness'
import { memoryStorage } from './memory-storage'
import { aPhoneWhoseMacAlsoAnswers } from './phone-fake-mac'
import { conv, forestOf, task } from './forest-fixture'
import { emptyStateReads } from '../lib/listing-of'

const DAY = 86_400_000
const now = Date.now()

const row = (
  id: string,
  profile: string,
  days: number,
  more: Partial<ResumableSessionInfo> = {},
): ResumableSessionInfo => ({
  sessionId: id,
  provider: 'claude',
  cwd: '/fictional/work',
  status: 'idle',
  state: { is: 'idle' } as AgentState,
  named: null,
  approvalMode: 'ask',
  profileId: profile,
  reasoningEffort: null,
  model: null,
  planMode: null,
  adoptedAt: null,
  hasTranscript: true,
  child: null,
  lastEnding: 'completed',
  updatedAt: now - days * DAY,
  running: 'not-running',
  ref: { provider: 'claude', sessionId: `thread-${id}`, cwd: '/fictional/work', rotation: 0 },
  resumeRefusal: null,
  ...more,
})

// Starred is read oldest first, so only an order by recency puts the newest on top.
const listed = [
  row('starred-older', 'developer', 6, { named: { label: 'W2', title: 'Menu page' } }),
  row('starred-newer', 'developer', 1, { named: { label: 'W4', title: 'Garden plan' } }),
  row('brobot-own', 'brobot', 2),
  row('review', 'review-lead', 5, {
    state: { is: 'needs-you' },
    named: { label: 'W7', title: 'Check the captions' },
  }),
  // Hours old, so the words saying how long ago read the same on both mounts.
  row('latest', 'review-lead', 0.2),
  row('middle', 'developer', 3),
]
const stars = [
  phoneStarredEntry('starred-older', 'Menu page'),
  phoneStarredEntry('starred-newer', 'Garden plan'),
]
const agents = {
  identities: [{ id: 'aid:review-lead', slug: 'review-lead', displayName: 'Quill' }],
  foldersWithoutARow: [],
  use: [],
  defaultApprovalMode: 'ask',
} as unknown as AgentIdentities
const readIdentities = async ({
  sessionIds,
}: ConversationIdentityBatchInput): Promise<ConversationIdentity[]> =>
  sessionIds.map((conversation, at) => ({
    conversation,
    address: `W9.${String(at + 1)}`,
    title: `Saved title of ${conversation}`,
    author: { kind: 'agent', conversation },
  }))
const listing = (rows: readonly ResumableSessionInfo[]): ListingAnswer => ({
  resumable: rows,
  unresumable: [],
  published: {
    epoch: { run: 'fictional-run', n: 0 },
    seq: 1,
    covers: { population: 'listing', complete: true },
  },
})

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()))
afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
  screenFacts().update({ forest: null })
})

/**
 * Each section as drawn: its headings and count, then each row's id, words and hover, in order.
 * When and where stand on the phone's line and only on the hover of the Mac's, so they are read
 * from the hover on both.
 */
function drawn(root: Element) {
  const words = (element: Element | null | undefined) =>
    element?.textContent?.replace(/\s+/g, ' ').trim() ?? null
  return [...root.querySelectorAll('[data-cy^="rail-section-"]')].map((section) => ({
    section: section.getAttribute('data-cy'),
    other: words(section.querySelector('[data-cy="rail-other-conversations"]')),
    heading: words(section.querySelector('.section-name')),
    count: words(section.querySelector('.count')),
    rows: [...section.querySelectorAll<HTMLElement>('[data-session-id]')].map((one) => {
      const row = one.querySelector('.conversation-row')!.cloneNode(true) as HTMLElement
      for (const part of row.querySelectorAll('.rail-standing-age, .rail-standing-tail'))
        part.remove()
      return [
        one.dataset.sessionId,
        words(row),
        row.querySelector<HTMLElement>('small[data-standing]')?.title,
      ]
    }),
  }))
}

/** What the Mac hands over when a window opens `id`: its record, with nothing said yet. */
const handedOver = (id: string) => {
  const listedRow = listed.find((one) => one.sessionId === id)!
  return {
    ...createdSession({
      sessionId: id,
      profileId: listedRow.profileId ?? 'default',
      cwd: listedRow.cwd,
    }),
    handover: 'recorded',
    history: { entries: [], from: 1, hasOlder: false, turnAligned: true },
  }
}

/** The records a Mac window holds once it has opened `id`, through the window's own store. */
async function heldOnTheMac(id: string): Promise<readonly SessionRecord[]> {
  const quiet = () => () => {}
  const store = createSessionStore({
    ...emptyStateReads(),
    look: async () => handedOver(id),
    onEvent: quiet,
    onLiveness: quiet,
  } as unknown as ClientSessionApi)
  await store.look(id)
  return store.live.value
}

/** The whole listing, or, with the quick first read given, a listing that is still being read. */
const whole = (rows: readonly ResumableSessionInfo[], first?: readonly RecentConversation[]) =>
  first === undefined ? listing(rows) : new Promise<never>(() => {})

async function theMacsRail(
  rows: readonly ResumableSessionInfo[],
  first?: readonly RecentConversation[],
  open: readonly SessionRecord[] = [],
) {
  vi.stubGlobal('api', {
    ...inertDesktop,
    runtime: {
      ...inertRuntime,
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      listConversations: async () => whole(rows, first),
      ...(first === undefined ? {} : { listRecentConversations: async () => first }),
    },
  })
  const StarredRail = defineComponent({
    setup() {
      const starred = provideConversationStars({ listStarredConversations: async () => stars })
      onMounted(starred.refresh)
      return () => h(SideRail, { open, activeId: null, place: null, agents, readIdentities })
    },
  })
  const m = mount(StarredRail, {}, { width: 266, height: 1200 })
  await expect.poll(() => m.all('open-starred-starred-newer').length).toBe(1)
  await expect.poll(() => m.host.textContent).toContain('Conversation W9.')
  const sections = drawn(m.q('rail-conversations'))
  m.unmount()
  return sections
}

/** What the Mac answers the phone, by the command's kind. */
const answers: Record<string, (body: unknown) => unknown> = {
  providerCatalogue: () => PROVIDER_DESCRIPTORS,
  agentIdentities: () => agents,
  listStarredConversations: () => stars,
  readConversationIdentities: (body) => readIdentities(body as ConversationIdentityBatchInput),
}

async function thePhonesList(
  rows: readonly ResumableSessionInfo[],
  first?: readonly RecentConversation[],
  holds?: string,
) {
  aPhoneWhoseMacAlsoAnswers((body) => {
    const answer =
      body.kind === 'listConversations'
        ? () => whole(rows, first)
        : body.kind === 'listRecentConversations' && first !== undefined
          ? () => first
          : body.kind === 'look' && holds !== undefined && body.sessionId === holds
            ? () => handedOver(holds)
            : answers[body.kind]
    if (answer === undefined) return undefined
    return Promise.resolve(answer(body)).then((value) => Response.json({ value }))
  })
  const m = mount(PhoneBrowser, {}, { width: 390, height: 1200 })
  const list = () => m.host.querySelector('[data-screen="conversations"]')!
  await expect
    .poll(() => list().querySelector('[data-cy="open-starred-starred-newer"]'))
    .not.toBeNull()
  await expect.poll(() => list().textContent).toContain('Conversation W9.')
  if (holds !== undefined) {
    // Opened from its row, as a person does: the phone then holds its record.
    list().querySelector<HTMLElement>(`[data-cy="open-session-${holds}"]`)!.click()
    await expect
      .poll(() => m.host.querySelector('[data-screen="conversation"]')?.checkVisibility())
      .toBe(true)
  }
  const sections = drawn(list())
  const latest = list().querySelector('[data-session-id="latest"]')?.textContent ?? ''
  m.unmount()
  return { sections, latest }
}

it('the phone draws the sections, order and row words the Mac’s rail draws', async () => {
  const mac = await theMacsRail(listed)
  expect(mac.map((one) => one.section)).toEqual([
    'rail-section-starred',
    'rail-section-brobot',
    'rail-section-needs-you',
    'rail-section-recent',
  ])
  // Starred by recency, as Recent is ordered, not in the order the starred read gave.
  expect(mac[0]!.rows.map(([id]) => id)).toEqual(['starred-newer', 'starred-older'])
  expect(mac[2]!.other).toBe('Other conversations')
  expect(mac[3]!.rows.map(([id]) => id)).toEqual([
    'latest',
    'starred-newer',
    'middle',
    'starred-older',
  ])
  // The agent is called by its name, not its slug.
  expect(mac[3]!.rows[0]![1]).toContain('Quill')

  expect((await thePhonesList(listed)).sections).toEqual(mac)
})

it('the phone does not say the Mac’s own window holds a row elsewhere', async () => {
  const held = listed.map((one) =>
    one.sessionId === 'latest' ? { ...one, running: 'in-a-window' as const } : one,
  )
  // The listing says a window holds it: a Mac window that does not hold it says so on the hover.
  const elsewhere = (await theMacsRail(held)).flatMap((one) => one.rows)
  expect(elsewhere.find(([id]) => id === 'latest')?.[2]).toContain(OPEN_IN_ANOTHER_WINDOW)
  const holding = await thePhonesList(held)
  expect(holding.latest).not.toContain(OPEN_IN_ANOTHER_WINDOW)
  expect(holding.sections).toEqual((await thePhonesList(listed)).sections)
})

it('while the list is still read, the phone draws the rail’s quick first rows', async () => {
  const first = listed.map((one) => ({
    sessionId: one.sessionId,
    profileId: one.profileId,
    provider: one.provider,
    cwd: one.cwd,
    updatedAt: one.updatedAt,
    running: one.running,
    identity: null,
  }))
  const mac = await theMacsRail(listed, first)
  expect(mac.find((one) => one.section === 'rail-section-recent')?.count).toBe('5 shown')
  expect((await thePhonesList(listed, first)).sections).toEqual(mac)
})

// A worker with three open pieces: the one that names it and two others, newest given first.
const others = [
  { piece: 'fictional-newer', label: 'W8.3', title: 'Newer pass' },
  { piece: 'fictional-older', label: 'W8.2', title: 'Older pass' },
]
const withAWorker = [
  ...listed,
  row('helper', 'review-lead', 4, {
    worker: { identity: 'aid:review-lead', giver: 'review', number: 2, bornAs: 'helper' },
    named: { label: 'W8.4', title: 'Newest pass', more: 2, others },
  }),
]
/** A read of the who-called-whom tree: the same three pieces, and one the row does not name. */
const theTree = forestOf([
  conv('review', null),
  conv('helper', 'review'),
  task('helper', 'fictional-newest', 'W8.4', 'Newest pass', 'review', 'working', { givenAt: 3 }),
  task('helper', 'fictional-newer', 'W8.3', 'Newer pass', 'review', 'working', { givenAt: 2 }),
  task('helper', 'fictional-older', 'W8.2', 'Older pass', 'review', 'working', { givenAt: 1 }),
  task('helper', 'fictional-tree', 'W8.9', 'Only in the tree', 'review', 'working', { givenAt: 4 }),
])

it.each([
  ['in a fresh window', null],
  ['after the tree was read', theTree],
])("the phone lists a worker's three pieces as the rail does, %s", async (_, forest) => {
  const helperOf = (sections: Awaited<ReturnType<typeof theMacsRail>>) =>
    sections.flatMap((one) => one.rows).find(([id]) => id === 'helper')?.[1] ?? ''
  screenFacts().update({ forest })
  const mac = await theMacsRail(withAWorker)
  for (const piece of ['Newest pass', 'W8.3 · Newer pass', 'W8.2 · Older pass'])
    expect(helperOf(mac)).toContain(piece)
  expect(helperOf(mac)).not.toContain('more')
  // A piece only the tree names is listed on neither screen: the phone's rows must equal these.
  expect(helperOf(mac)).not.toContain('Only in the tree')
  screenFacts().update({ forest })
  expect((await thePhonesList(withAWorker)).sections).toEqual(mac)
})

it('a conversation the window holds is drawn the same on the phone and the Mac', async () => {
  const mac = await theMacsRail(listed, undefined, await heldOnTheMac('middle'))
  expect(mac.flatMap((one) => one.rows).some(([id]) => id === 'middle')).toBe(true)
  expect((await thePhonesList(listed, undefined, 'middle')).sections).toEqual(mac)
})
