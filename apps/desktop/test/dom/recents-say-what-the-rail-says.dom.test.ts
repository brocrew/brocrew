import { afterEach, expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import SideRail from '../../src/renderer/src/components/SideRail.vue'
import NewConversation from '../../src/renderer/src/components/NewConversation.vue'
import { screenFacts, type RailSays } from '../../src/renderer/src/composables/useWhoCalledWhom'
import type { ListedConversation } from '../../src/renderer/src/lib/conversation-list'
import { createAttachmentBook, NEW_CONVERSATION } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES } from '../../src/renderer/src/lib/launch-choices'
import { createProviderBlockStore } from '../../src/renderer/src/lib/provider-limit-facts'
import { acceptLiveness, type SessionRecord } from '../../src/renderer/src/lib/session-record'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { OPEN_IN_ANOTHER_WINDOW } from '../../src/renderer/src/lib/taking-over'
import { applyEvent } from '../../src/renderer/src/lib/transcript'
import { listingOf } from '../lib/listing-of'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { META, mount, permission, record, unmountAll } from './harness'

const NOW = Date.now()
const LIMIT = {
  providerBlockStatus: 'current',
  providerBlock: { provider: 'claude', resetsAt: NOW + 3600000 },
} as const
const read = (one: Element) => one.textContent?.replace(/\s+/g, ' ').trim() ?? ''

afterEach(() => {
  unmountAll()
  screenFacts().update({ railSays: null })
  delete (window as { api?: unknown }).api
})

const listed: ResumableSessionInfo = {
  provider: 'claude',
  sessionId: 'held-menu',
  cwd: '/made-up/bakery',
  status: 'idle',
  state: { is: 'idle' },
  named: null,
  running: 'not-running',
  profileId: META.profileId,
  reasoningEffort: null,
  model: null,
  planMode: null,
  adoptedAt: null,
  hasTranscript: true,
  child: null,
  lastEnding: 'completed',
  updatedAt: NOW,
  approvalMode: 'ask',
  ref: { provider: 'claude', sessionId: 'held-menu', cwd: '/made-up/bakery', rotation: 0 },
  resumeRefusal: null,
}

function heldRecord(): SessionRecord {
  const one = reactive(record([], 'held-menu'))
  one.meta = { ...META, sessionId: 'held-menu' }
  return one
}

/** The rail over one listed conversation, and the start page fed by it, as the app does. */
async function railOver(
  row: ResumableSessionInfo,
  open: readonly SessionRecord[],
  blocks = createProviderBlockStore(),
) {
  ;(window as { api?: unknown }).api = {
    runtime: {
      listConversations: listingOf(async () => [row]),
      listResumable: async () => [row],
      listUnresumable: async () => [],
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
    },
  }
  const rail = mount(
    SideRail,
    { providerBlocks: blocks, open, activeId: null, place: null, onSelect: () => undefined },
    { width: 251.68, height: 900 },
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
  const exposed = rail.vm as unknown as {
    says: ReadonlyMap<string, RailSays>
    theOneList: readonly ListedConversation[] | null
  }
  return {
    rail,
    says: () => exposed.says.get(row.sessionId),
    /** The conversation's card on the start page. */
    recent: async (): Promise<Element> => {
      // The screen hands the rail's own sayings to the rest of the window, as it does in the app.
      screenFacts().update({ railSays: exposed.says })
      const form = mount(
        NewConversation,
        {
          recent: exposed.theOneList,
          draft: '',
          busy: false,
          error: null,
          handing: createAttachmentBook().handing(NEW_CONVERSATION),
          defaultProvider: 'claude',
          defaultApprovalMode: 'ask',
          capabilities: CAPABILITY_FIXTURE,
          choices: NO_LAUNCH_CHOICES,
        },
        { width: 1180, height: 900 },
      )
      await nextTick()
      return form.q(`recent-conversation-${row.sessionId}`)
    },
  }
}

// The host's listing says the conversation is idle with no limit; only this window's own record
// of it knows the live fact.
it.each([
  {
    fact: 'a question waiting on a person',
    held: () => {
      const one = heldRecord()
      applyEvent(one.control, permission('menu-ask'))
      return one
    },
    live: () => undefined,
  },
  {
    fact: 'a stop at its limit',
    held: heldRecord,
    live: (one: SessionRecord, blocks: ReturnType<typeof createProviderBlockStore>) => {
      one.agentState = { is: 'idle' }
      acceptLiveness(one, { state: 'ended', since: NOW, ...LIMIT })
      blocks.accept(one.sessionId, LIMIT)
    },
  },
])('a held conversation with $fact says the same in the rail and the recents', async (row) => {
  const one = row.held()
  const blocks = createProviderBlockStore()
  const { rail, says, recent } = await railOver(listed, [one], blocks)
  row.live(one, blocks)
  await nextTick()
  await expect.poll(() => says()?.word).not.toBe('idle')
  const said = says()!
  expect(read(rail.host.querySelector(`#rail-state-${one.sessionId}`)!)).toContain(said.word)

  const card = await recent()
  expect(read(card)).toContain(said.word)
  expect(card.getAttribute('aria-label')).toContain(said.detail ?? said.word)
})

// The host says only that a window holds it, not which one.
it.each([
  { where: 'this window', open: () => [heldRecord()], elsewhere: false },
  { where: 'another window', open: () => [], elsewhere: true },
])('a conversation open in $where', async ({ open, elsewhere }) => {
  const { recent } = await railOver({ ...listed, running: 'in-a-window' }, open())
  const card = await recent()
  expect(read(card).includes(OPEN_IN_ANOTHER_WINDOW)).toBe(elsewhere)
  expect(card.getAttribute('aria-label')!.includes(OPEN_IN_ANOTHER_WINDOW)).toBe(elsewhere)
})
