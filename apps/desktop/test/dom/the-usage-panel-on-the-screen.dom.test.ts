import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import {
  runtime,
  installRuntimeScreenFixture,
  disposeRuntimeScreenFixture,
  sessions,
} from './runtime-screen-fixture'
import { mount, META } from './harness'
import { screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { settleFrames as settle } from './settle-dom'
import { openCard, usagePills, words } from './usage-cards'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

/** The usage panel over the real screen: where its row and its link take a person. */

const original = { width: window.innerWidth, height: window.innerHeight }

const listed = (sessionId: string, provider: typeof META.provider) => ({
  sessionId,
  provider,
  connectionId: `${provider}:sign-in`,
  state: { is: 'active' },
  running: 'in-a-window',
  cwd: '/fictional/work',
  status: 'idle',
  named: null,
  profileId: 'default',
  approvalMode: 'ask',
  model: 'fern-large',
  reasoningEffort: 'high',
  planMode: null,
  adoptedAt: null,
  hasTranscript: true,
  child: null,
  lastEnding: 'completed',
  updatedAt: 1800000000000,
  ref: { provider, sessionId: `thread-${sessionId}`, cwd: '/fictional/work', rotation: 0 },
  resumeRefusal: null,
})

beforeEach(async () => {
  installRuntimeScreenFixture()
  await page.viewport(1200, 800)
})

afterEach(async () => {
  vi.restoreAllMocks()
  runtime.listResumable.mockReset().mockResolvedValue([])
  runtime.whatIsBeingDone.mockReset().mockResolvedValue({ readAt: 1, conversations: [] })
  runtime.attachOpen.mockReset()
  screenFacts().update({ atWork: null })
  disposeRuntimeScreenFixture()
  await page.viewport(original.width, original.height)
})

it('outlines the shown conversation’s pill, opens a row’s conversation and shows Connections', async () => {
  const here = META.provider
  const elsewhere = here === 'claude' ? 'codex' : 'claude'
  runtime.listResumable.mockResolvedValue([
    listed('fictional-source', here),
    listed('fictional-other', elsewhere),
  ] as never)
  runtime.whatIsBeingDone.mockResolvedValue({
    readAt: 1,
    conversations: [
      {
        conversation: 'fictional-source',
        identity: 'editor',
        told: { said: 'nothing', because: 'nothing-has-arrived' },
        status: 'idle',
        streaming: false,
        since: 1,
        context: { kind: 'tokens', used: 42_000 },
      },
    ],
  })
  runtime.attachOpen.mockResolvedValueOnce([
    {
      ...META,
      sessionId: 'fictional-source',
      handover: 'attached',
      history: { entries: [], from: 0, hasOlder: false, turnAligned: true },
    },
  ])
  await sessions.attachOpen()
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => usagePills(m).length).toBe(2)
  await settle()

  const pill = (provider: string) => m.q(`usage-pill-${provider}`)
  const edge = (provider: string) => getComputedStyle(pill(provider)).borderTopColor
  expect(edge(here)).not.toBe(edge(elsewhere))

  // Away from the conversation, no pill is outlined.
  m.q('rail-team').click()
  await settle()
  expect(edge(here)).toBe(edge(elsewhere))

  const readBefore = runtime.whatIsBeingDone.mock.calls.length
  pill(here).click()
  await expect.poll(() => runtime.whatIsBeingDone.mock.calls.length).toBe(readBefore + 1)
  const card = await openCard(m, here)
  await settle()
  const row = m.q('usage-row-fictional-source')
  expect(card.contains(row)).toBe(true)
  expect([...row.children].slice(1).map(words)).toEqual(['fern-large', 'high', '42k'])
  row.click()
  await settle()
  expect(m.q('app-usage-cards').matches(':popover-open')).toBe(false)
  expect(m.all('team-workspace')).toHaveLength(0)
  expect(m.q('conversation-pane').dataset['sessionId']).toBe('fictional-source')
  expect(edge(here)).not.toBe(edge(elsewhere))

  m.q('app-usage').click()
  await settle()
  m.q('usage-connections').click()
  await settle()
  expect(m.q('settings-tab-providers').getAttribute('aria-selected')).toBe('true')
  expect(m.q('app-usage-cards').matches(':popover-open')).toBe(false)
})

/** What main answers of one conversation's context, as of a moment. */
const doing = (readAt: number, used: number) => ({
  readAt,
  conversations: [
    {
      conversation: 'fictional-source',
      identity: 'editor',
      told: { said: 'nothing' as const, because: 'nothing-has-arrived' as const },
      status: 'idle' as const,
      streaming: false,
      since: 1,
      context: { kind: 'tokens' as const, used },
    },
  ],
})

/** The window comes to the front, which glances at once. */
async function glance(): Promise<void> {
  window.dispatchEvent(new Event('focus'))
  await settle()
}

/** The screen on a page with no conversation, with the usage panel closed. */
async function awayFromAConversation() {
  runtime.listResumable.mockResolvedValue([listed('fictional-source', 'claude')] as never)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  const m = mount(RuntimeScreen, {}, { width: 1200, height: 800 })
  await expect.poll(() => usagePills(m).length).toBe(1)
  m.q('rail-waiting').click()
  await settle()
  expect(m.all('conversation-pane')).toHaveLength(0)
  const context = () => words(m.q('usage-row-fictional-source').lastElementChild!)
  return { m, context }
}

it('glances at what agents are doing for the open panel only, away from a conversation', async () => {
  const { m, context } = await awayFromAConversation()
  const reads = () => runtime.whatIsBeingDone.mock.calls.length
  const closed = reads()
  await glance()
  expect(reads()).toBe(closed)

  runtime.whatIsBeingDone.mockResolvedValue(doing(100, 10_000))
  m.q('usage-pill-claude').click()
  await settle()
  expect(context()).toBe('10k')
  const open = reads()
  runtime.whatIsBeingDone.mockResolvedValue(doing(200, 20_000))
  await glance()
  expect(reads()).toBe(open + 1)
  expect(context()).toBe('20k')

  m.q('app-usage-cards').hidePopover()
  await settle()
  await glance()
  expect(reads()).toBe(open + 1)
})

it('never replaces a newer answer with an older one that arrives late', async () => {
  const { m, context } = await awayFromAConversation()
  let release!: (answer: ReturnType<typeof doing>) => void
  runtime.whatIsBeingDone.mockImplementationOnce(
    () => new Promise((resolve) => (release = resolve)),
  )
  runtime.whatIsBeingDone.mockResolvedValue(doing(200, 20_000))
  // The first opening's read is still out when the second opening's answers.
  m.q('usage-pill-claude').click()
  await settle()
  m.q('app-usage-cards').hidePopover()
  await settle()
  m.q('usage-pill-claude').click()
  await settle()
  expect(context()).toBe('20k')
  release(doing(100, 10_000))
  await settle()
  expect(context()).toBe('20k')
})
