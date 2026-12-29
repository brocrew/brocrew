import { afterEach, beforeAll, expect, it } from 'vitest'
import { nextTick } from 'vue'
import WorkingTogether from '../../src/renderer/src/components/WorkingTogether.vue'
import {
  railFacts,
  screenFacts,
  useWhoCalledWhom,
  type RailSays,
} from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import type { SessionRecord } from '../../src/renderer/src/lib/session-record'
import { theirConversations } from '../../src/renderer/src/lib/team-roster'
import type { AgentState } from '../../src/shared/agent-state-contracts'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import type { HeldWork } from '../../src/shared/task-contracts'
import type { WorkEdge } from '../../src/shared/who-called-whom'
import { answerTheCatalogue } from './answered-catalogue'
import { castTheWork } from './cast-reading'
import { META, mount, unmountAll } from './harness'
import { heldRecord, ordinaryRowBase, railOver } from './ordinary-rail-rows.fixture'

/**
 * Every state a conversation can be in, with and without a usage limit and a piece waiting on
 * purpose, and the word each list says of it: the left menu for a conversation the host lists and
 * for one open here, the Team page, and the Agent tab.
 */

interface Says {
  readonly state: AgentState
  readonly work?: HeldWork
  readonly plain: string
  /** What it says with a piece waiting on purpose, at its limit, and with both. */
  readonly waiting: string
  readonly limited: string
  readonly both: string
}
const always = (plain: string) => ({ plain, waiting: plain, limited: plain, both: plain })
const LIMIT = { limited: 'Claude limit', both: 'Claude limit' }

const SAYS: Readonly<Record<string, Says>> = {
  idle: { state: { is: 'idle' }, plain: 'idle', waiting: 'waiting on you', ...LIMIT },
  stalled: {
    state: { is: 'idle' },
    work: { state: 'stalled' },
    ...always('not being worked on'),
    ...LIMIT,
  },
  answered: {
    state: { is: 'idle' },
    work: { state: 'answered', outcome: 'done' },
    ...always('answered (done)'),
    ...LIMIT,
  },
  scheduled: { state: { is: 'scheduled', dueAt: null }, ...always('scheduled'), ...LIMIT },
  active: { state: { is: 'active' }, ...always('active') },
  picking: {
    state: { is: 'active', waitingForAPick: 'model' },
    ...always('waiting for the model switch'),
  },
  'needs-you': { state: { is: 'needs-you' }, ...always('needs you') },
  disconnected: { state: { is: 'disconnected' }, ...always('disconnected') },
  asks: {
    state: { is: 'waiting-on-an-answer', from: 'Ada' },
    ...always('waiting on an answer from Ada'),
  },
  owes: { state: { is: 'owes-an-answer', to: ['Ada'] }, ...always('owes an answer to Ada') },
  background: {
    state: { is: 'in-the-background', what: 'npm run build' },
    ...always('running in the background · npm run build'),
  },
  gave: { state: { is: 'waiting-on-a-worker', on: ['Ada'] }, ...always('waiting on Ada') },
}
const WITH = ['plain', 'waiting', 'limited', 'both'] as const
const CASES = Object.entries(SAYS).flatMap(([name, says]) =>
  WITH.map((having) => ({ id: `${name}-${having}`, having, ...says })),
)
const EXPECTED = Object.fromEntries(CASES.map((one) => [one.id, one[one.having]]))

const NOW = Date.now()
const CWD = '/made-up/bakery'
const STATUS = 'Until the menu is agreed.'

const ROWS = CASES.map(({ id, having, state }): ResumableSessionInfo => ({
  ...ordinaryRowBase,
  sessionId: id,
  cwd: CWD,
  state,
  running: 'not-running',
  updatedAt: NOW,
  ref: { provider: 'claude', sessionId: `thread-${id}`, cwd: CWD, rotation: 0 },
  resumeRefusal: null,
  ...(having === 'waiting' || having === 'both'
    ? {
        waitingOnPurpose: {
          label: 'W1.2',
          status: STATUS,
          on: { kind: 'person', request: 'menu' },
        },
      }
    : {}),
  ...(having === 'limited' || having === 'both'
    ? {
        providerBlockStatus: 'current',
        providerBlock: { provider: 'claude', resetsAt: NOW + 3_600_000 },
      }
    : {}),
}))

beforeAll(answerTheCatalogue)
afterEach(() => {
  unmountAll()
  railFacts().update({ listedConversations: null })
  screenFacts().update({ railSays: null, reading: null })
  delete (window as { api?: unknown }).api
})

/** The left menu over every case: listed by the host, or each one open in this window. */
async function leftMenu(openHere: boolean) {
  const open = openHere
    ? CASES.map(({ id, state }) => {
        const record = heldRecord(id, CWD, NOW) as SessionRecord
        record.agentState = state
        return record
      })
    : []
  const waiting = {
    readAt: NOW,
    rowsUnread: 0,
    conversations: CASES.map(({ id, work }) => ({
      conversation: id,
      identity: 'recipe-worker',
      waiting: null,
      work: work ?? null,
    })),
  }
  const rail = await railOver({ resumable: ROWS }, { open, waiting }, { width: 252 })
  const { says, theOneList } = rail.vm as unknown as {
    says: ReadonlyMap<string, RailSays>
    theOneList: readonly ListedConversation[]
  }
  return { says, theOneList }
}
const wordsOf = (says: ReadonlyMap<string, RailSays>) =>
  Object.fromEntries([...says].map(([id, one]) => [id, one.word]))

it.each([
  { row: 'the host lists', openHere: false },
  { row: 'open in this window', openHere: true },
])('the left menu, for a conversation $row', async ({ openHere }) => {
  const { says } = await leftMenu(openHere)
  expect(wordsOf(says)).toEqual(EXPECTED)
  expect(says.get('idle-waiting')!.detail).toBe(`waiting on you: ${STATUS}`)
  expect(says.get('idle-both')!.detail).toContain('Stopped: Claude’s limit')
  expect(says.get('idle-plain')!.detail).toBeUndefined()
})

it('the Team page', async () => {
  const { theOneList } = await leftMenu(false)
  const rows = theirConversations(theOneList, 'recipe-worker', new Set())!
  expect(Object.fromEntries(rows.map((row) => [row.conversation, row.word]))).toEqual(EXPECTED)
})

it('the Agent tab, which counts only the ones that say idle as idle', async () => {
  const { says } = await leftMenu(false)
  screenFacts().update({ railSays: says })
  castTheWork({
    at: NOW,
    gave: CASES.map(({ id }): WorkEdge => ({
      piece: `piece-${id}`,
      label: 'W1.2',
      title: 'Plan the menu',
      from: META.sessionId,
      fromIdentity: 'brobot',
      to: id,
      toIdentity: 'recipe-worker',
      state: 'working',
      givenAt: NOW,
      endedAt: null,
    })),
  })
  const tab = mount(
    WorkingTogether,
    {
      reading: useWhoCalledWhom().reading.value,
      conversation: META.sessionId,
      identities: [],
      canOpen: true,
    },
    { width: 560, height: 1000 },
  )
  tab.q('cast-everyone').click()
  await nextTick()
  const words = CASES.map(({ id }) => [id, tab.q(`cast-tile-word-${id}`).textContent?.trim()])
  expect(Object.fromEntries(words)).toEqual(EXPECTED)
  expect(tab.q('cast-sub-agents-totals').textContent).toMatch(/47\s*active\s*1\s*idle/)
  expect(tab.all('cast-tile-on-purpose-idle-waiting')).toHaveLength(1)
  expect(tab.all('cast-tile-on-purpose-idle-both')).toHaveLength(0)
})
