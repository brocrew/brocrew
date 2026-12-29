import { afterEach, beforeEach, expect, it } from 'vitest'
import { useWhoCalledWhom } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { openAgentPanel, panelRead } from './conversation-panel-screen'
import {
  disposeRuntimeScreenFixture,
  installRuntimeScreenFixture,
  runtime,
} from './runtime-screen-fixture'
import { settleFrames as settle } from './settle-dom'

const { default: RuntimeScreen } =
  await import('../../src/renderer/src/components/RuntimeScreen.vue')

beforeEach(installRuntimeScreenFixture)
afterEach(disposeRuntimeScreenFixture)

/** `fictional-source` on its Graph, with the agent of `holder` on its Agent tab. */
async function onTheGraph(holder: string) {
  const read = panelRead()
  const rows = read.children.rows.map((row) => ({ ...row, conversation: holder }))
  runtime.whoCalledWhom.mockImplementation(async ({ sessionId }) =>
    sessionId === read.conversation
      ? { ...read, children: { ...read.children, rows } }
      : { ...panelRead(0), conversation: sessionId },
  )
  const m = await openAgentPanel(RuntimeScreen, true)
  const card = () => m.host.querySelector<HTMLElement>(`.agent-chip[data-conversation="${holder}"]`)
  await expect.poll(card).not.toBeNull()
  m.q('main-tab-graph').click()
  await settle()
  const chosen = () =>
    ['conversation', 'tasks', 'graph'].filter(
      (one) => m.q(`main-tab-${one}`).getAttribute('aria-selected') === 'true',
    )
  expect(chosen()).toEqual(['graph'])
  return { m, card, chosen, cast: useWhoCalledWhom() }
}

it.each(['fictional-target', 'not-yet-read'])(
  'shows the conversation of %s itself, and Back returns to the Graph',
  async (holder) => {
    const { m, card, chosen, cast } = await onTheGraph(holder)
    card()!.click()
    await expect.poll(() => cast.shownConversation.value).toBe(holder)
    await settle()
    expect(chosen()).toEqual(['conversation'])
    m.q('nav-back').click()
    await expect.poll(() => cast.shownConversation.value).toBe('fictional-source')
    await settle()
    expect(chosen()).toEqual(['graph'])
  },
)

it('keeps the tab when the conversation could not be opened', async () => {
  const { card, chosen, cast } = await onTheGraph('not-yet-read')
  runtime.look.mockRejectedValueOnce(new Error('A fictional refusal'))
  const asked = runtime.look.mock.calls.length
  card()!.click()
  await expect.poll(() => runtime.look.mock.calls.length).toBe(asked + 1)
  await settle()
  expect(cast.shownConversation.value).toBe('fictional-source')
  expect(chosen()).toEqual(['graph'])
})

it('keeps the chosen tab for a press that names none', async () => {
  const { chosen, cast } = await onTheGraph('fictional-target')
  cast.goTo.value?.('fictional-target')
  await expect.poll(() => cast.shownConversation.value).toBe('fictional-target')
  await settle()
  expect(chosen()).toEqual(['graph'])
})
