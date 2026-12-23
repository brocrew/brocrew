import { expect, it } from 'vitest'
import { reactive, type VNode, h } from 'vue'
import type { ConnectionView } from '../../src/shared/connection-views'
import type { ApiKeyStatus, AuthState } from '../../src/shared/runtime-ipc'
import { connectionKindFixtures, serverKindFixture } from '../../look/fixtures/connection-reads'
import { providersBridge } from '../../look/fixtures/providers'
import { connectionsCardCleanUp, mountConnections, settle, type } from './connections-card.fixture'

connectionsCardCleanUp()

const row = (id: string, kind: string, name: string, host?: string): ConnectionView => ({
  id,
  provider: 'codex',
  kind,
  name,
  ...(host === undefined ? {} : { host }),
  status: { state: 'unknown', reason: 'Not checked.' },
})
const LISTED = [
  row('codex:sign-in', 'codex-subscription', 'Subscription'),
  row('codex:harbor-server', 'codex-server', 'Harbor box', 'harbor-box'),
]
const signedInAs = (account: string): AuthState => ({
  state: 'usable',
  login: 'account',
  account,
  expiresAt: null,
})
const NO_KEY: ApiKeyStatus = { provider: 'codex', set: false, setAt: null, inUse: false }

const all = (cy: string) => document.querySelectorAll<HTMLElement>(`[data-cy="${cy}"]`)

/** The list is there; this computer's key and sign-in haven't answered yet. */
async function stillLoading() {
  providersBridge()
  const held: ((listed: readonly ConnectionView[]) => void)[] = []
  let slow = false
  let serverSays: ((answer: AuthState) => void) | undefined
  Object.assign(window.api.runtime, {
    connectionKinds: async () => [...connectionKindFixtures('codex'), serverKindFixture('codex')],
    connectionViews: () =>
      slow ? new Promise((resolve) => held.push(resolve)) : Promise.resolve(LISTED),
    checkProviderAuth: ({ connectionId }: { connectionId?: string }) =>
      connectionId === 'codex:harbor-server' && slow
        ? new Promise((resolve) => (serverSays = resolve))
        : Promise.resolve({ state: 'usable', login: 'account', expiresAt: null }),
    onProvidersChanged: () => () => {},
    updateProviderConnection: async (change: { name: string }) => ({ ...LISTED[1]!, ...change }),
  })
  const facts = reactive<{ signInAuth: AuthState | null; keyStatus: ApiKeyStatus | null }>({
    signInAuth: null,
    keyStatus: null,
  })
  const { host } = mountConnections('codex', facts, { 'sign-in': (): VNode => h('span') })
  await settle()
  all('connection-row')[1]!.click()
  await settle()
  slow = true
  return {
    host,
    facts,
    serverSays: (answer: AuthState) => serverSays!(answer),
    /** From here on, the list takes its time again. */
    slowDown: () => (slow = true),
    /** The read still under way ends. */
    async listed() {
      slow = false
      for (const answer of held.splice(0)) answer(LISTED)
      await settle()
    },
  }
}
const press = async (cy: string) => {
  all(cy)[0]!.click()
  await settle()
}

it.each([
  { what: 'the question before a removal', press: 'server-remove', opens: 'server-remove-confirm' },
  { what: 'the Add connection menu', press: 'connection-add', opens: 'connection-add-api-key' },
])('$what stays open while the page goes on loading', async ({ press: button, opens }) => {
  const { facts, listed } = await stillLoading()
  await press(button)
  const opened = all(opens)[0]!
  opened.focus()

  facts.signInAuth = signedInAs('fern@example.test')
  await settle()
  facts.keyStatus = NO_KEY
  await settle()
  expect(all(opens)[0]).toBe(opened)
  await listed()
  expect(all(opens)[0]).toBe(opened)
  expect(document.activeElement).toBe(opened)
})

it.each([
  { what: 'a new name', open: ['connection-edit'], field: 'connection-name' },
  {
    what: 'a new key',
    open: ['connection-add', 'connection-add-api-key'],
    field: 'provider-key-input',
  },
])('$what half typed stays while the page goes on loading', async ({ open, field }) => {
  const { facts, listed } = await stillLoading()
  for (const button of open) await press(button)
  type(all(field)[0]!, 'fictional')
  facts.signInAuth = signedInAs('fern@example.test')
  facts.keyStatus = NO_KEY
  await settle()
  await listed()
  expect((all(field)[0] as HTMLInputElement).value).toBe('fictional')
})

it.each([
  {
    what: 'signs in as someone else',
    change: { signInAuth: signedInAs('cedar@example.test') },
  },
  { what: 'gets a key', change: { keyStatus: { ...NO_KEY, set: true, setAt: 1, inUse: true } } },
])('the question stays when this computer $what', async ({ change }) => {
  const { facts, listed, slowDown } = await stillLoading()
  facts.signInAuth = signedInAs('fern@example.test')
  facts.keyStatus = NO_KEY
  await listed()
  await press('server-remove')
  const question = all('server-remove-confirm')[0]!

  slowDown()
  Object.assign(facts, change)
  await settle()
  expect(all('provider-connection')).toHaveLength(1)
  expect(all('server-remove-confirm')[0]).toBe(question)
  await listed()
  expect(all('provider-connection')).toHaveLength(2)
  expect(all('server-remove-confirm')[0]).toBe(question)
})

it('a name saved while a row is out brings that row back', async () => {
  const { facts, listed, slowDown } = await stillLoading()
  facts.signInAuth = signedInAs('fern@example.test')
  facts.keyStatus = NO_KEY
  await listed()
  await press('connection-edit')
  type(all('connection-name')[0]!, 'Harbor')
  slowDown()
  facts.signInAuth = signedInAs('cedar@example.test')
  await settle()
  expect(all('provider-connection')).toHaveLength(1)
  await press('connection-save')
  await listed()
  expect(all('provider-connection')).toHaveLength(2)
})

/** The question is open in a small box, and the server is about to answer again. */
async function askedInASmallBox() {
  const page = await stillLoading()
  page.facts.signInAuth = signedInAs('fern@example.test')
  page.facts.keyStatus = NO_KEY
  await page.listed()
  page.slowDown()
  await press('server-check')
  await press('server-remove')
  const { host } = page
  // The browser's own way of holding a place isn't there in every such change.
  host.style.cssText = 'height: 320px; overflow: auto; overflow-anchor: none'
  const question = all('server-remove-confirm')[0]!
  question.scrollIntoView({ block: 'nearest' })
  return {
    host,
    question,
    async serverAnswers() {
      page.serverSays({
        state: 'unknown',
        server: 'cannot-connect',
        reason: "Can't reach the server.",
        command: 'ssh harbor-box',
      })
      await settle()
      expect(all('server-line')[0]!.textContent).toContain("Can't reach the server.")
    },
  }
}

it('the question stays in view when the server answers above it', async () => {
  const { host, question, serverAnswers } = await askedInASmallBox()
  await serverAnswers()
  const seen = host.getBoundingClientRect()
  const now = question.getBoundingClientRect()
  expect(now.top).toBeGreaterThanOrEqual(seen.top)
  expect(now.bottom).toBeLessThanOrEqual(seen.bottom)
})

it.each([
  { what: 'another connection is chosen', leave: () => all('connection-row')[0]!.click() },
  { what: 'someone scrolled up', leave: () => {} },
])('the page stays where it is when $what', async ({ leave }) => {
  const { host, serverAnswers } = await askedInASmallBox()
  leave()
  await settle()
  host.scrollTop = 0
  await settle()
  await serverAnswers()
  expect(host.scrollTop).toBe(0)
})
