import { waitFor } from './lib/f093-host'
import { aHeldMachine } from './helpers/holding-a-working-turn'
import type { PersistedEventInfo, TranscriptEvent } from '../src/shared/conversation-events'
import type { PieceRow } from '../src/shared/task-contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionMachine } from '@brobot2/runtime'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { RuntimeEvent } from '@brobot2/runtime'
import { ProviderDouble } from './lib/provider-double'
import { providerDescriptor, type Provider } from '@brobot2/shared'
import {
  billingNotice as suppliedBillingNotice,
  transcriptMessageForDisplay,
} from '../src/main/error-presentation'
import type { SessionStore } from '../src/main/db/session-store'
import { ApiKeys } from '../src/main/connections/secrets'
import { keyPolicies } from '../src/main/connections/index'
import { RuntimeHost } from './helpers/test-host'
import { theStallAndItsAsk } from '../src/main/runtime/reply-rails'
import { applyEvent, createTranscript, type NoticeItem } from '../src/renderer/src/lib/transcript'
import { type ApiKeyCheck, type ProvidersChangedMessage } from '../src/shared/runtime-ipc'
import { derivePieces } from '../src/shared/tasks'
import { UNDRIVEN_SENTENCES } from '../src/shared/stalled-work'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'
import { RecordingSink, neutralHostDeps } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'

/**
 * # An account its provider would not bill is said so, with the key and the ways out
 *
 * A saved key whose account can't pay fails every turn. The runtime marks such a refusal by its
 * code (Claude's `billing_error`, Codex's `usageLimitExceeded` on a key); its own tests are in
 * `claude-runtime.test.ts` and `codex-runtime.test.ts`. Here, each surface:
 *
 *  - §1 the conversation's notice names the key and the ways out;
 *  - §2 the piece it was driving stalls on its own cause, at once;
 *  - §3 its giver is told why, and who has to act;
 *  - §4 Providers stops calling the key ready until a turn or a check on it works, and nothing is
 *    sent again.
 *
 * Fake values only: no key, token or login is read or written by any test here.
 */

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §1 · the conversation's own notice
// ─────────────────────────────────────────────────────────────────────────────────────────────

const BILLING = 'Credit balance is too low'
const billingNotice = (provider: Provider, onAKey: boolean) =>
  suppliedBillingNotice(providerDescriptor(provider).displayName, onAKey)

const started = (provider: Provider): RuntimeEvent => ({
  type: 'session',
  state: 'started',
  ref: { provider, sessionId: 'thread_1', cwd: '/tmp/x', rotation: 0 },
})

const noticesFor = (...events: RuntimeEvent[]): NoticeItem[] => {
  const state = createTranscript()
  for (const event of events) {
    const row = transcriptMessageForDisplay({ event }, state.ref?.provider)
    applyEvent(
      state,
      row.event,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      row.errorFacts,
    )
  }
  return state.items.filter((item): item is NoticeItem => item.kind === 'notice')
}

const refusedBill = (message: string, onAKey: boolean): RuntimeEvent => ({
  type: 'error',
  message,
  fatal: false,
  billingRefused: true,
  ...(onAKey ? { onAKey: true as const } : {}),
})

describe('§1 · the billing refusal’s notice names the key and the ways out', () => {
  it('🔴 Claude on a saved key: the key, credit for its account, another key — said once', () => {
    const notices = noticesFor(
      started('claude'),
      refusedBill(BILLING, true),
      // The turn's own ending repeats the provider's sentence; it is not drawn twice.
      { type: 'error', message: `turn failed: ${BILLING}`, fatal: false },
      { type: 'turn', state: 'failed', billingRefused: true, onAKey: true },
    )
    const errors = notices.filter((notice) => notice.level === 'error')
    expect(errors.map((notice) => notice.text)).toEqual([billingNotice('claude', true)])
    const said = billingNotice('claude', true)
    expect(said).toBe('No credit left on this key. Add credit or use another key.')
    expect(notices.map((notice) => notice.text).join(' ')).not.toContain(BILLING)
  })

  it('⚑ Claude on a login: the account’s billing, never a key it does not run on', () => {
    const [notice] = noticesFor(started('claude'), refusedBill(BILLING, false)).filter(
      (one) => one.level === 'error',
    )
    expect(notice?.text).toBe(billingNotice('claude', false))
    expect(notice?.text).not.toContain('the API key saved')
  })

  it('🔴 Codex on a saved key: the same ways out, named for Codex', () => {
    const quota = 'Quota exceeded. Check your plan and billing details.'
    const [notice] = noticesFor(started('codex'), refusedBill(quota, true)).filter(
      (one) => one.level === 'error',
    )
    expect(notice?.text).toBe(billingNotice('codex', true))
    expect(notice?.text).toBe('No credit left on this key. Add credit or use another key.')
  })

  it('⚑ a second refusal in the same turn is said once', () => {
    const notices = noticesFor(
      started('claude'),
      refusedBill(BILLING, true),
      refusedBill(BILLING, true),
    ).filter((one) => one.level === 'error')
    expect(notices).toHaveLength(1)
  })

  it('⚑ control: an error the provider did not mark is its own sentence, as before', () => {
    const notices = noticesFor(started('claude'), { type: 'error', message: BILLING, fatal: false })
    expect(notices.map((notice) => notice.text)).toContain(BILLING)
    expect(notices.map((notice) => notice.text)).not.toContain(billingNotice('claude', true))
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §2 · the piece of work it was driving
// ─────────────────────────────────────────────────────────────────────────────────────────────

let ordinal = 0
let rowClock = 9_000_000
const row = (event: TranscriptEvent): PersistedEventInfo => ({
  ordinal: ordinal++,
  at: (rowClock += 1_000),
  event,
})
const theTask = (entries: TranscriptEvent[]): PieceRow => {
  ordinal = 0
  rowClock = 9_000_000
  const found = derivePieces('sess_worker', entries.map(row), { backgroundWakesIt: true })[0]
  if (found === undefined) throw new Error('no piece was folded')
  return found
}

const itsTurn: TranscriptEvent[] = [
  {
    type: 'work_given',
    piece: 'work_7',
    label: 'W1.7',
    parent: 'work_root',
    givenBy: 'sess_giver',
    title: 'Build the index',
    brief: 'build the index',
  },
  { type: 'user_turn', text: 'build the index' },
  { type: 'status', state: 'working' },
]

describe('§2 · the piece it was driving stalls on the billing refusal', () => {
  it('🔴 a message waiting to drive it does not keep it working: the refusal is said at once', () => {
    const queued = {
      type: 'message_queued',
      messageId: 'msg_follow_up',
      kind: 'notice',
      text: 'how is it going?',
    } as TranscriptEvent
    const task = theTask([
      ...itsTurn,
      queued,
      { type: 'turn', state: 'failed', billingRefused: true, onAKey: true },
    ])
    expect(task).toMatchObject({ state: 'stalled', stalledBecause: 'billing_refused' })
    // The control: the same message beside a turn that failed for nothing in particular holds it.
    expect(theTask([...itsTurn, queued, { type: 'turn', state: 'failed' }]).state).toBe('working')
  })

  it('🔴 a turn that failed for billing: `billing_refused`, not *its turn ended*', () => {
    const task = theTask([
      ...itsTurn,
      { type: 'turn', state: 'failed', billingRefused: true, onAKey: true },
      { type: 'status', state: 'idle' },
    ])
    expect(task).toMatchObject({ state: 'stalled', stalledBecause: 'billing_refused' })
  })

  it('⚑ control: a turn that failed on anything else waits on the person who wrote', () => {
    // The words that opened both turns are a person's. A turn's own ending leaves the piece with
    // them; a billing refusal is a fact its giver is owed, so it stalls whoever wrote.
    const task = theTask([
      ...itsTurn,
      { type: 'turn', state: 'failed' },
      { type: 'status', state: 'idle' },
    ])
    expect(task).toMatchObject({
      state: 'waiting-on-the-person-who-wrote',
      stalledBecause: null,
    })
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §3 · what its giver is told
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('§3 · the giver is told why, and that a person has to fix it', () => {
  it('🔴 the account would not be billed, and a person has to add credit to it', () => {
    const said = theStallAndItsAsk('billing_refused', null)
    expect(said).toBe(UNDRIVEN_SENTENCES.billing_refused.replace(/\.$/, ''))
    expect(said).toContain('would not bill the account it runs on')
    expect(said).toContain('add credit to that account')
  })
})

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §4 · the Providers card, through the host
// ─────────────────────────────────────────────────────────────────────────────────────────────

/** The machine behind each handle, so a test ends its turns by hand, and what each was sent. */
const controls = new Map<FakeSessionHandle, { machine: SessionMachine; sent: string[] }>()

/** A turn that stays `working` until the test ends it, as the provider would. */
function heldByTheTest(handle: FakeSessionHandle): FakeSessionHandle {
  const { queue, machine, status } = aHeldMachine(handle)
  const sent: string[] = []
  let closing: Promise<void> | null = null
  const proxy = new Proxy(handle, {
    get(target, property) {
      if (property === 'events') return (): AsyncIterable<RuntimeEvent> => queue
      if (property === 'status') return status
      if (property === 'send') {
        return async (text: string): Promise<void> => {
          if (machine.beginTurn() === null) throw new Error('cannot send: a turn is in progress')
          sent.push(text)
        }
      }
      if (property === 'close') {
        return (): Promise<void> =>
          (closing ??= (async () => {
            if (machine.beginClose()) {
              if (machine.hasProviderWork) machine.forceEnd(false)
              machine.closeSession(handle.ref)
              queue.close()
            }
            await target.close()
          })())
      }
      const value = Reflect.get(target, property, target) as unknown
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value
    },
  })
  controls.set(proxy, { machine, sent })
  return proxy
}

describe('§4 · Providers stops calling the key ready, until a turn or a check on it works', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-f101-')
  let userData: string
  let store: SessionStore
  let keys: ApiKeys
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let moved: ProvidersChangedMessage[]
  let counter: number
  let window: RecordingSink
  let keySavedAt: number
  let checkSays: ApiKeyCheck | Promise<ApiKeyCheck>
  let checksStarted: number

  beforeEach(async () => {
    ;({ dir: userData, store } = scratch)
    // The first key is saved at 1, before every life the host starts (its clock is the real one).
    keySavedAt = 1
    keys = await ApiKeys.open(userData, () => keySavedAt)
    checkSays = { ok: true }
    checksStarted = 0
    handles = []
    moved = []
    counter = 0
    const issued = new FakeProviderSessions()
    host = scratch.host({
      apiKeys: keys,
      keyWhenUnasked: (provider) => keys.status(provider).set,
      providersMoved: (message) => moved.push(message),
      askTheProvider: async () => {
        checksStarted++
        return checkSays
      },
      ...neutralHostDeps(() => userData),
      createRuntime: (provider: Provider) =>
        new ProviderDouble(provider, handles, issued, {
          decorate: heldByTheTest,
          decorateResumes: true,
        }),
      ...syntheticHomesUnder(() => userData),
      newSessionId: () => `sess_${++counter}`,
    })
    window = new RecordingSink('webContents:1')
    expect(await keys.set('claude', 'sk-ant-fake-not-a-key')).toBeNull()
  })

  const turnsIn = (sessionId: string): number =>
    store.events(sessionId).filter((one) => one.event.type === 'turn').length

  /** A message handed to the provider; the answer ends its turn as the test says. */
  const aTurnSentOn = async (sessionId: string) => {
    const before = turnsIn(sessionId)
    const { machine, sent } = controls.get(handleOf.get(sessionId)!)!
    const count = sent.length
    await host.send(sessionId, 'hello', window)
    await waitFor(() => sent.length === count + 1, 'the message to reach the provider')
    return async (ending: (machine: SessionMachine) => void): Promise<string[]> => {
      ending(machine)
      await waitFor(() => turnsIn(sessionId) === before + 1, 'the turn row')
      return sent
    }
  }

  /** A message to a conversation, and its turn as the test ends it. */
  const aTurnOn = async (sessionId: string, ending: (machine: SessionMachine) => void) =>
    (await aTurnSentOn(sessionId))(ending)

  const handleOf = new Map<string, FakeSessionHandle>()
  const aConversation = async (provider: Provider = 'claude'): Promise<string> => {
    const { sessionId } = await host.createSession({ provider }, window)
    handleOf.set(sessionId, handles.at(-1)!)
    return sessionId
  }

  /** A new conversation, a message sent to it, and its turn as the test ends it. */
  const aTurnEndingAs = async (
    ending: (machine: SessionMachine) => void,
  ): Promise<{ sessionId: string; sent: string[] }> => {
    const sessionId = await aConversation()
    return { sessionId, sent: await aTurnOn(sessionId, ending) }
  }

  const refusedForBilling = (machine: SessionMachine): void => {
    machine.completeTurn('failed', BILLING, undefined, undefined, {
      billingRefused: true,
      onAKey: true,
    })
  }

  it('🔴 a turn refused for billing on the key: the key says so, and the window is told', async () => {
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
    const { sent } = await aTurnEndingAs(refusedForBilling)
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toEqual({
      at: expect.any(Number),
      aLoginRunsWithoutIt: keyPolicies.claude.loginRunsWithoutAKey(),
    })
    expect(moved).toContainEqual({ what: 'key', provider: 'claude' })
    // No retry: the one message was sent once, and nothing was sent again.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(sent).toHaveLength(1)
    expect(withoutWhatThisAppAdds(sent[0] ?? '')).toMatch(/hello$/)
    // And the other provider's key is untouched.
    expect(await host.apiKeyStatus('codex')).not.toHaveProperty('refusedForBilling')
  })

  it('🔴 a turn on the key that works again lets go of it', async () => {
    await aTurnEndingAs(refusedForBilling)
    moved = []
    await aTurnEndingAs((machine) => machine.completeTurn('completed'))
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
    expect(moved).toContainEqual({ what: 'key', provider: 'claude' })
  })

  it('🔴 a turn the provider rejects the key on: the key says so until it is replaced', async () => {
    await aTurnEndingAs((machine) => {
      machine.completeTurn('failed', 'Fictional rejection', undefined, undefined, {
        loginRefused: true,
        onAKey: true,
      })
    })
    expect(await host.apiKeyStatus('claude')).toMatchObject({ rejected: true })
    expect(await host.apiKeyStatus('codex')).not.toHaveProperty('rejected')
    expect(moved).toContainEqual({ what: 'key', provider: 'claude' })

    await host.setApiKey('claude', 'sk-ant-another-fake')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('rejected')
  })

  it('⚑ a key replaced is not the key refused', async () => {
    await aTurnEndingAs(refusedForBilling)
    await host.setApiKey('claude', 'sk-ant-another-fake')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
  })

  it('⚑ control: a turn that failed for another reason leaves the key as it was', async () => {
    await aTurnEndingAs((machine) => machine.completeTurn('failed', 'API Error: 500'))
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
    expect(moved.filter((one) => one.what === 'key')).toEqual([])
  })

  it('🔴 a refusal from a conversation still on a key replaced since marks nothing', async () => {
    const { sessionId } = await aTurnEndingAs(refusedForBilling)
    const endIt = await aTurnSentOn(sessionId)
    keySavedAt = Date.now()
    await host.setApiKey('claude', 'sk-ant-another-fake')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
    // The turn already running on the first key is refused again.
    await endIt(refusedForBilling)
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
  })

  it('🔴 a turn that works on a conversation started before the key leaves the refusal standing', async () => {
    const older = await aConversation()
    const endOlder = await aTurnSentOn(older)
    keySavedAt = Date.now()
    await host.setApiKey('claude', 'sk-ant-another-fake')
    await aTurnEndingAs(refusedForBilling)
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
    await endOlder((machine) => machine.completeTurn('completed'))
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
  })

  it('⚑ a refusal on a login, not the key, marks nothing', async () => {
    await aTurnEndingAs((machine) =>
      machine.completeTurn('failed', BILLING, undefined, undefined, { billingRefused: true }),
    )
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
  })

  it('⚑ removing the key lets go of its refusal', async () => {
    await aTurnEndingAs(refusedForBilling)
    await host.removeApiKey('claude')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
  })

  it('⚑ a Codex key out of quota is marked on the Codex card, not Claude’s', async () => {
    expect(await keys.set('codex', 'sk-fake-openai-not-a-key')).toBeNull()
    const sessionId = await aConversation('codex')
    await aTurnOn(sessionId, refusedForBilling)
    expect((await host.apiKeyStatus('codex')).refusedForBilling).toBeDefined()
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
  })

  it('🔴 a check that finds the account can’t pay marks the key; one that ran a request clears it', async () => {
    checkSays = { ok: false, cannotPay: true, reason: 'cannot pay' }
    expect(await host.checkApiKey('claude')).toMatchObject({ ok: false, cannotPay: true })
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
    expect(moved).toContainEqual({ what: 'key', provider: 'claude' })
    // A check that only listed the models says nothing about the account.
    checkSays = { ok: true }
    await host.checkApiKey('claude')
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
    checkSays = { ok: true, answeredARequest: true }
    await host.checkApiKey('claude')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
  })

  it('🔴 a check that rejects the key marks it as a rejected turn does, until a check passes', async () => {
    moved = []
    checkSays = { ok: false, rejected: true, reason: 'Fictional rejection' }
    await host.checkApiKey('claude')
    expect(await host.apiKeyStatus('claude')).toMatchObject({ rejected: true })
    expect(await host.apiKeyStatus('codex')).not.toHaveProperty('rejected')
    expect(moved).toContainEqual({ what: 'key', provider: 'claude' })
    moved = []
    checkSays = { ok: true }
    await host.checkApiKey('claude')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('rejected')
    expect(moved).toContainEqual({ what: 'key', provider: 'claude' })
  })

  it('⚑ a check refused any other way, as a 403, leaves the key as it was', async () => {
    moved = []
    checkSays = { ok: false, reason: 'Key refused for this check. Check key permissions.' }
    await host.checkApiKey('claude')
    expect(await host.apiKeyStatus('claude')).not.toHaveProperty('rejected')
    expect(moved).toEqual([])
  })

  it.each(['save', 'remove-and-save'] as const)(
    'a late check failure leaves the replacement key alone after %s, even in the same clock tick',
    async (change) => {
      let finish!: (answer: ApiKeyCheck) => void
      checkSays = new Promise((resolve) => {
        finish = resolve
      })
      const checking = host.checkApiKey('claude')
      await waitFor(() => checksStarted === 1, 'the first key check')
      if (change === 'remove-and-save') await host.removeApiKey('claude')
      await host.setApiKey('claude', 'sk-fictional-replacement')
      finish({ ok: false, cannotPay: true, reason: 'fictional billing refusal' })
      await checking
      expect(await host.apiKeyStatus('claude')).not.toHaveProperty('refusedForBilling')
    },
  )

  it.each(['save', 'remove-and-save'] as const)(
    'a late check success leaves the replacement key’s refusal alone after %s',
    async (change) => {
      let finish!: (answer: ApiKeyCheck) => void
      checkSays = new Promise((resolve) => {
        finish = resolve
      })
      const checking = host.checkApiKey('claude')
      await waitFor(() => checksStarted === 1, 'the first key check')
      if (change === 'remove-and-save') await host.removeApiKey('claude')
      await host.setApiKey('claude', 'sk-fictional-replacement')
      checkSays = { ok: false, cannotPay: true, reason: 'fictional billing refusal' }
      await host.checkApiKey('claude')
      expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
      finish({ ok: true, answeredARequest: true })
      await checking
      expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
    },
  )

  it('a key change during the final status read keeps a newer billing refusal', async () => {
    let finish!: (answer: ApiKeyCheck) => void
    checkSays = new Promise((resolve) => {
      finish = resolve
    })
    const checking = host.checkApiKey('claude')
    await waitFor(() => checksStarted === 1, 'the first key check')
    const earlier = keys.status('claude')
    let release!: (status: typeof earlier) => void
    const pending = new Promise<typeof earlier>((resolve) => {
      release = resolve
    })
    const refresh = vi.spyOn(keys, 'refreshStatus').mockImplementationOnce(() => pending)
    finish({ ok: true, answeredARequest: true })
    await waitFor(() => refresh.mock.calls.length === 1, 'the final status read')
    await host.setApiKey('claude', 'fictional-replacement-key')
    checkSays = { ok: false, cannotPay: true, reason: 'fictional billing refusal' }
    await host.checkApiKey('claude')
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
    release(earlier)
    await checking
    expect((await host.apiKeyStatus('claude')).refusedForBilling).toBeDefined()
  })

  it('⚑ the words for the way out follow the platform: on Windows, whether Claude Code’s login is there', () => {
    const aLogin = JSON.stringify({ claudeAiOauth: { accessToken: 'fake-token', expiresAt: 1 } })
    expect(keyPolicies.claude.loginRunsWithoutAKey('win32', () => null)).toBe(false)
    expect(
      keyPolicies.claude.loginRunsWithoutAKey('win32', () => aLogin),
      'an expired one is renewed',
    ).toBe(true)
    expect(keyPolicies.claude.loginRunsWithoutAKey('darwin', () => null)).toBe(true)
    expect(keyPolicies.codex.loginRunsWithoutAKey('win32', () => null)).toBe(true)
  })
})
