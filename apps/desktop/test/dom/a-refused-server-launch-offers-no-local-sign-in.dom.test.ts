import { expect, it } from 'vitest'
import { ref, shallowReactive } from 'vue'
import type { ProviderConnection } from '@brobot2/shared'
// The module, not the barrel: `@brobot2/runtime`'s index reaches `node:fs`, which this project cannot import.
import { allProviderCapabilities } from '../../../../packages/runtime/src/capabilities'
import type { ClientApi } from '../../src/shared/client-api'
import type { ProviderLaunchChoices } from '../../src/shared/provider-launch'
import { DEFAULT_PROFILE_ID, type LaunchRefusal } from '../../src/shared/runtime-ipc'
import type { Mounted } from './harness'
import { visible } from './harness'
import { desktopClient } from '../lib/desktop-client'
import { createModelLists } from '../lib/model-lists-fixture'
import { createAttachmentBook, draftKey } from '../../src/renderer/src/lib/drafts'
import { NO_LAUNCH_CHOICES, type LaunchChoices } from '../../src/renderer/src/lib/launch-choices'
import {
  mountNewConversation,
  offered,
  providerLaunchFixture,
  settleProviderLaunch as settle,
} from './provider-launch.fixture'

/**
 * A refused start on a server connection is the server's to explain: the page keeps the refusal and
 * the draft, and does not offer this Mac's sign-in, which would send the person to the wrong machine.
 * A refused local start with a sign-in refusal still offers it.
 */

providerLaunchFixture()

const SUBSCRIPTION = 'codex:sign-in'
const SERVER = 'codex:fictional-server'
const WORDS = 'Fictional words to send.'
const SERVER_SAID = 'The server link was interrupted.'
const SIGN_IN_SAID = 'Codex is not signed in on this profile.'
const NOT_SIGNED_IN = { state: 'absent', reason: 'This profile has never been signed in.' } as const

const row = (id: string, host?: string): ProviderConnection => ({
  id,
  provider: 'codex',
  name: id,
  authMethod: 'sign-in',
  credentialSource: 'provider-sign-in',
  ...(host === undefined ? {} : { sshHost: host }),
  enabled: true,
})

/** What the app answers: the subscription and one server, both offered. */
function answer(): ProviderLaunchChoices {
  const pair = { model: 'fictional-model', effort: 'fictional-low' }
  return {
    list: {
      provider: 'codex',
      models: [],
      notAsked: null,
      standIn: null,
      lastPicked: null,
      startsOn: { ...pair, from: 'the-providers-default' },
    },
    auth: { state: 'usable', login: 'account', expiresAt: null },
    ready: true,
    connections: offered([row(SUBSCRIPTION), row(SERVER, 'build-box')]),
    defaultConnectionId: SUBSCRIPTION,
    defaultModel: pair,
    defaultModelToSend: null,
  }
}

/**
 * The page on one connection, behind a host whose busy, error, refusal word and draft move.
 * With holdChecks, each sign-in check waits until release() answers it.
 */
async function frontDoor(held: string, holdChecks = false) {
  const runtime = window.api.runtime
  const checks: unknown[] = []
  const waiting: (() => void)[] = []
  runtime.checkProviderAuth = async (asked) => {
    checks.push(asked)
    if (holdChecks) await new Promise<void>((done) => waiting.push(done))
    return NOT_SIGNED_IN
  }
  const release = async (): Promise<void> => {
    waiting.shift()?.()
    await settle()
  }
  const api: ClientApi = {
    ...desktopClient(
      () => runtime,
      () => undefined,
    ),
    providerLaunchChoices: async () => answer(),
  }
  const lists = createModelLists(() => api)
  void lists.read('codex')
  await settle()
  const choices = ref<LaunchChoices>({
    ...NO_LAUNCH_CHOICES,
    provider: 'codex',
    connectionId: held,
    model: 'fictional-model',
  })
  const host = shallowReactive({
    busy: false,
    error: null as string | null,
    refusedAs: null as LaunchRefusal | null,
    draft: WORDS,
  })
  // The mount spreads these on every render, so the getters keep the host's moves tracked.
  const m = mountNewConversation(
    api,
    choices,
    {
      defaultProvider: 'codex',
      providerReadiness: { codex: true },
      defaultApprovalMode: 'ask',
      approvalDefaultChosen: true,
      handing: createAttachmentBook().handing(draftKey('fictional-server-sign-in-door')),
      capabilities: allProviderCapabilities(),
      lists,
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
    },
    { width: 1000, height: 900 },
  )
  await settle()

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

it('a local sign-in answer already shown goes when the server is chosen, and its refusal asks nothing', async () => {
  const { m, choices, checks, refusedWith } = await frontDoor(SUBSCRIPTION)
  await refusedWith('sign-in', SIGN_IN_SAID)
  expect(visible(m.q('sign-in-panel'))).toBe(true)
  choices.value = { ...choices.value, connectionId: SERVER }
  await settle()
  expect(panelOf(m)).toBeNull()
  await refusedWith(null, SERVER_SAID)
  expect(m.q('command-error').textContent?.trim()).toBe(SERVER_SAID)
  expect(checks).toHaveLength(1)
  expect(panelOf(m)).toBeNull()
})

it('a local check still running when the server is chosen never draws its answer there', async () => {
  const { m, choices, checks, refusedWith, release } = await frontDoor(SUBSCRIPTION, true)
  await refusedWith('sign-in', SIGN_IN_SAID)
  expect(checks).toHaveLength(1)
  choices.value = { ...choices.value, connectionId: SERVER }
  await settle()
  expect(panelOf(m)).toBeNull()
  await release()
  expect(panelOf(m)).toBeNull()
  await refusedWith(null, SERVER_SAID)
  expect(m.q('command-error').textContent?.trim()).toBe(SERVER_SAID)
  expect(checks).toHaveLength(1)
  expect(panelOf(m)).toBeNull()
})
