import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { compatibilityConnectionId } from '@brobot2/shared'
import type {
  KeptOnThePreviousAccount,
  ProvidersChangedMessage,
} from '../../src/shared/runtime-ipc'
import { railFacts, screenFacts } from '../../src/renderer/src/composables/useWhoCalledWhom'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle } from './connections-card.fixture'
import { cutsOf } from './drawn'
import { connectionCards, openCard, usageCards, usagePills, words } from './usage-cards'

/**
 * After an account switch, agents that run something in the background stay on the account before.
 * The account's card and its place in Settings say how many, and move them on one press.
 */

const CLAUDE = compatibilityConnectionId('claude', 'sign-in')
let kept: KeptOnThePreviousAccount[]
let hear: ((message: ProvidersChangedMessage) => void)[]
const move = vi.fn<(input: { connectionId: string }) => Promise<number>>()
const opened = vi.fn()

connectionsCardCleanUp()
beforeEach(() => {
  kept = []
  hear = []
  move.mockReset()
  opened.mockReset()
  providersBridge()
  Object.assign(window.api.runtime, {
    keptOnThePreviousAccount: async () => kept,
    moveToTheCurrentAccount: move,
    onProvidersChanged: (listener: (message: ProvidersChangedMessage) => void) => {
      hear.push(listener)
      return () => {}
    },
  })
  railFacts().update({
    runningConversations: ['ada', 'ali', 'noor'].map((sessionId) => ({
      sessionId,
      provider: 'claude' as const,
      connectionId: CLAUDE,
      state: { is: 'in-the-background' as const, what: `pnpm test ${'and more '.repeat(12)}` },
    })),
  })
  screenFacts().update({ goTo: opened })
})
afterEach(() => {
  railFacts().update({ runningConversations: null })
  screenFacts().update({ goTo: null })
})

const now = async (conversations: readonly string[]): Promise<void> => {
  kept = conversations.length === 0 ? [] : [{ connectionId: CLAUDE, conversations }]
  for (const listener of hear) listener({ what: 'previous-account', provider: 'claude' })
  await settle()
}
const line = (root: ParentNode): HTMLElement | null =>
  root.querySelector('[data-cy="previous-account"]')
const button = (root: ParentNode): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>('[data-cy="previous-account-move"]')!

it('the card says how many, open and closed, a dot shows it unopened, and all of it goes with the last', async () => {
  const m = await usageCards()
  await settle()
  const [pill] = usagePills(m)
  const dot = () => pill!.querySelector('[data-cy="usage-pill-previous-account"]')
  expect(dot()).toBeNull()
  expect(words(connectionCards(m)[0]!)).not.toContain('previous account')

  await now(['ada', 'ali'])
  expect(dot()).not.toBeNull()
  expect(pill!.title).toContain('2 still on the previous account')
  expect(words(connectionCards(m)[0]!.querySelector('summary')!)).toContain(
    '2 still on the previous account',
  )

  const card = await openCard(m, 'claude')
  await settle()
  expect(words(line(card)!)).toContain('2 agents still use the previous account.')
  expect(words(line(card)!)).toContain('Moving ends their background commands.')
  expect(words(button(card))).toBe('Move them now')
  const row = (id: string) => words(card.querySelector(`[data-cy="usage-row-${id}"]`)!)
  expect(row('ada')).toContain('previous account')
  expect(row('noor')).not.toContain('previous account')
  card.querySelector<HTMLElement>('[data-cy="usage-row-ada"]')!.click()
  expect(opened).toHaveBeenCalledWith('ada')

  await now(['ali'])
  expect(words(line(card)!)).toContain('1 agent still uses the previous account.')
  await now([])
  expect(line(card)).toBeNull()
  expect(dot()).toBeNull()
})

it('one press moves them, and says so while it runs; one that moved nobody can be tried again', async () => {
  let done!: (moved: number) => void
  move.mockImplementationOnce(() => new Promise((resolve) => (done = resolve)))
  const m = await usageCards()
  await now(['ada', 'ali'])
  const card = await openCard(m, 'claude')
  await settle()
  button(card).click()
  await settle()
  expect(move).toHaveBeenCalledExactlyOnceWith({ connectionId: CLAUDE })
  expect(words(button(card))).toBe('Moving…')
  expect(button(card).disabled).toBe(true)

  done(0)
  await settle()
  expect(words(line(card)!)).toContain('Couldn’t move them. Try again.')
  expect(button(card).disabled).toBe(false)
  move.mockResolvedValueOnce(2)
  button(card).click()
  await now([])
  expect(line(card)).toBeNull()
})

it('Settings says it beside the account, and a long background command keeps the columns in place', async () => {
  const m = mountConnections('claude')
  await settle()
  await now(['ada'])
  const pane = m.host.querySelector<HTMLElement>(`[data-connection="${CLAUDE}"]`)!
  expect(words(line(pane)!)).toContain('1 agent still uses the previous account.')
  const list = pane.querySelector<HTMLElement>('[data-cy="connection-working"]')!
  expect(words(list)).toContain('previous account')
  expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth)
  expect(cutsOf(line(pane)!)).toEqual([])
  await now([])
  expect(line(pane)).toBeNull()
})
