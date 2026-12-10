import { expect, it } from 'vitest'
import { shallowReactive } from 'vue'
// The module, not the barrel: `@brobot2/runtime`'s index reaches `node:fs`, which this project cannot import.
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'
import { DEFAULT_PROFILE_ID, type LaunchRefusal } from '../../src/shared/runtime-ipc'
import type { Mounted } from './harness'
import { visible } from './harness'
import {
  mountServerFrontDoor,
  providerLaunchFixture,
  SERVER,
  settleProviderLaunch as settle,
  SUBSCRIPTION,
} from './provider-launch.fixture'

/**
 * A refused start on a server connection is the server's to explain: the page keeps the refusal and
 * the draft, and does not offer this Mac's sign-in, which would send the person to the wrong machine.
 * A refused local start with a sign-in refusal still offers it.
 */

providerLaunchFixture()

const WORDS = 'Fictional words to send.'
const SERVER_SAID = 'The server link was interrupted.'
const SIGN_IN_SAID = 'Codex is not signed in on this profile.'
const NOT_SIGNED_IN = { state: 'absent', reason: 'This profile has never been signed in.' } as const

/**
 * The page on one connection, behind a host whose busy, error, refusal word and draft move.
 * With holdChecks, each sign-in check waits until release() answers it.
 */
async function frontDoor(held: string, holdChecks = false) {
  const checks: unknown[] = []
  const waiting: (() => void)[] = []
  window.api.runtime.checkProviderAuth = async (asked) => {
    checks.push(asked)
    if (holdChecks) await new Promise<void>((done) => waiting.push(done))
    return NOT_SIGNED_IN
  }
  const release = async (): Promise<void> => {
    waiting.shift()?.()
    await settle()
  }
  const host = shallowReactive({
    busy: false,
    error: null as string | null,
    refusedAs: null as LaunchRefusal | null,
    draft: WORDS,
  })
  const { m, choices } = await mountServerFrontDoor(held, {
    capabilities: allProviderCapabilities(),
    get busy() {
      return host.busy
    },
    get error() {
      return host.error
    },
    get refusedAs() {
      return host.refusedAs
    },
    get draft() {
      return host.draft
    },
    onStart: () => {
      host.busy = true
    },
    'onUpdate:draft': (text: string) => {
      host.draft = text
    },
  })

  /** Send, then the host refuses it: the word, the sentence and the flag together. */
  const refusedWith = async (word: LaunchRefusal | null, said: string): Promise<void> => {
    host.draft = WORDS
    await settle()
    ;(m.q('send-prompt') as HTMLButtonElement).click()
    await settle()
    expect(host.busy).toBe(true)
    host.refusedAs = word
    host.error = said
    host.busy = false
    await settle()
  }
  return { m, choices, host, checks, refusedWith, release }
}

const panelOf = (m: Mounted): HTMLElement | null =>
  m.host.querySelector<HTMLElement>('[data-cy="sign-in-panel"]')

it('a refused start on a server keeps its refusal and draft, and offers no sign-in on this Mac', async () => {
  for (const word of [null, 'sign-in'] as const) {
    const { m, host, checks, refusedWith } = await frontDoor(SERVER)
    await refusedWith(word, SERVER_SAID)
    const name = String(word)
    expect(m.q('command-error').textContent?.trim(), name).toBe(SERVER_SAID)
    expect(host.draft, name).toBe(WORDS)
    expect(checks, name).toEqual([])
    expect(panelOf(m), name).toBeNull()
  }
})

it('a refused local start with a sign-in refusal still offers sign-in', async () => {
  const { m, host, checks, refusedWith } = await frontDoor(SUBSCRIPTION)
  await refusedWith('sign-in', SIGN_IN_SAID)
  expect(m.q('command-error').textContent?.trim()).toBe(SIGN_IN_SAID)
  expect(host.draft).toBe(WORDS)
  expect(checks).toEqual([{ provider: 'codex', profileId: DEFAULT_PROFILE_ID }])
  expect(visible(m.q('sign-in-panel'))).toBe(true)
  expect(m.q('sign-in-heading').textContent?.trim()).toBe('Sign in to use Codex with this agent')
})

/** On the server view after one local check: no panel, and its refusal asks nothing more. */
async function serverRefusalAsksNothing({
  m,
  checks,
  refusedWith,
}: Awaited<ReturnType<typeof frontDoor>>): Promise<void> {
  expect(panelOf(m)).toBeNull()
  await refusedWith(null, SERVER_SAID)
  expect(m.q('command-error').textContent?.trim()).toBe(SERVER_SAID)
  expect(checks).toHaveLength(1)
  expect(panelOf(m)).toBeNull()
}

it('a local sign-in answer already shown goes when the server is chosen, and its refusal asks nothing', async () => {
  const door = await frontDoor(SUBSCRIPTION)
  const { m, choices, refusedWith } = door
  await refusedWith('sign-in', SIGN_IN_SAID)
  expect(visible(m.q('sign-in-panel'))).toBe(true)
  choices.value = { ...choices.value, connectionId: SERVER }
  await settle()
  await serverRefusalAsksNothing(door)
})

it('a local check still running when the server is chosen never draws its answer there', async () => {
  const door = await frontDoor(SUBSCRIPTION, true)
  const { m, choices, checks, refusedWith, release } = door
  await refusedWith('sign-in', SIGN_IN_SAID)
  expect(checks).toHaveLength(1)
  choices.value = { ...choices.value, connectionId: SERVER }
  await settle()
  expect(panelOf(m)).toBeNull()
  await release()
  await serverRefusalAsksNothing(door)
})
