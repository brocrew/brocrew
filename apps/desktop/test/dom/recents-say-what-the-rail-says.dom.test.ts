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

// The host's listing says the conversation is idle with no limit; only this window's own record
// of it knows the live fact.
it.each([
  {
    fact: 'a question waiting on a person',
    held: () => {
      const one = reactive(record([], 'held-menu'))
      applyEvent(one.control, permission('menu-ask'))
      return one
    },
    live: () => undefined,
  },
  {
    fact: 'a stop at its limit',
    held: () => reactive(record([], 'held-menu')),
    live: (one: SessionRecord, blocks: ReturnType<typeof createProviderBlockStore>) => {
      one.agentState = { is: 'idle' }
      acceptLiveness(one, { state: 'ended', since: NOW, ...LIMIT })
      blocks.accept(one.sessionId, LIMIT)
    },
  },
])('a held conversation with $fact says the same in the rail and the recents', async (row) => {
  const one = row.held()
  one.meta = { ...META, sessionId: 'held-menu' }
  const blocks = createProviderBlockStore()
  ;(window as { api?: unknown }).api = {
    runtime: {
      listConversations: listingOf(async () => [listed]),
      listResumable: async () => [listed],
      listUnresumable: async () => [],
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
    },
  }
  const rail = mount(
    SideRail,
    { providerBlocks: blocks, open: [one], activeId: null, place: null, onSelect: () => undefined },
    { width: 251.68, height: 900 },
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
  row.live(one, blocks)
  await nextTick()
  const exposed = rail.vm as unknown as {
    says: ReadonlyMap<string, RailSays>
    theOneList: readonly ListedConversation[] | null
  }
  await expect.poll(() => exposed.says.get(one.sessionId)?.word).not.toBe('idle')
  const said = exposed.says.get(one.sessionId)!
  expect(read(rail.host.querySelector(`#rail-state-${one.sessionId}`)!)).toContain(said.word)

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
  const card = form.q(`recent-conversation-${one.sessionId}`)
  expect(read(card)).toContain(said.word)
  expect(card.getAttribute('aria-label')).toContain(said.detail ?? said.word)
})
