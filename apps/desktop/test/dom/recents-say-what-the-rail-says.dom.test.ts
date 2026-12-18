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
import { acceptProviderBlock } from '../../src/renderer/src/lib/session-record'
import type { ResumableSessionInfo } from '../../src/shared/runtime-ipc'
import { listingOf } from '../lib/listing-of'
import { CAPABILITY_FIXTURE } from '../provider-capability-fixture'
import { META, mount, record, unmountAll } from './harness'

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

it('a held conversation shows the same state and limit in the rail and the New conversation recents', async () => {
  // This window holds the conversation; the host's listing says it is idle with no limit.
  const one = reactive(record([], 'held-menu'))
  one.meta = { ...META, sessionId: 'held-menu', ...LIMIT }
  one.agentState = { is: 'idle' }
  const blocks = createProviderBlockStore()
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
  // The runtime screen gives a later state push to the rail and the held record; the listing
  // read the recents were given does not carry it.
  ;(rail.vm.hearStates as (message: unknown) => void)({
    moved: [{ conversation: one.sessionId, state: { is: 'idle' }, ...LIMIT }],
    kept: [],
  })
  acceptProviderBlock(one, LIMIT)
  blocks.accept(one.sessionId, LIMIT)
  await nextTick()
  const railState = () => rail.host.querySelector<HTMLElement>(`#rail-state-${one.sessionId}`)!
  await expect.poll(() => railState() && read(railState())).toContain('Claude limit')

  // The screen hands the rail's own sayings to the rest of the window, as it does in the app.
  const exposed = rail.vm as unknown as {
    says: ReadonlyMap<string, RailSays>
    theOneList: readonly ListedConversation[] | null
  }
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
  const word = exposed.says.get(one.sessionId)!.word
  expect(word).toContain('Claude limit')
  expect(read(card)).toContain(word)
  expect(read(card)).not.toContain('idle')
  expect(card.getAttribute('aria-label')).toContain(exposed.says.get(one.sessionId)!.detail!)
})
