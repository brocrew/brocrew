import { createModelLists } from './lib/provider-launch-fixture'
import type { ModelList } from '../src/shared/model-choice-contracts'
import { describe, expect, it } from 'vitest'

/**
 * # 🟠 293 §5 · a pre-auth model probe overwrites the freshly re-probed menu (289 rank 5)
 *
 * The host invalidates its memoized promise when a credential gesture settles, and `RuntimeScreen`
 * clears the profile's state and starts another ask — ⛔ **but `askModels` wrote every eventual
 * answer with no request identity.**
 *
 * > *Probe P1 for profile `work` begins under account A. A sign-in or a re-copy changes the
 * > credential, invalidates P1's cache entry, and starts P2. P2 resolves account B's models first.
 * > P1 resolves last and overwrites `models[work]` with account A's catalogue.*
 *
 * The launcher then offers models the current account cannot use, or hides models it can, and
 * selecting the stale offering fails only when somebody tries to start a conversation.
 *
 * ⚑ **UI-012 · re-aimed at `createModelLists`**, where the ticket and `forget` moved with
 * `RuntimeScreen`'s probes: the window's one holder of the model picker's lists keeps the same
 * rule. ⚠️ **`.render.test.ts` for the file's history** — it imported the screen's SFC; it now
 * imports the lib the rule lives in. Nothing is rendered here.
 *
 * ⚠️ **Every read below is a DEFERRED promise resolved by hand.** The finding is an ordering, and
 * an ordering that depends on which mock happened to settle first is not a test of it.
 */

const listFor = (id: string): ModelList => ({
  provider: 'claude',
  notAsked: null,
  standIn: null,
  models: [{ id, label: id, addedBy: 'the-provider' }],
  lastPicked: null,
  startsOn: null,
})
const ACCOUNT_A = listFor('a-only')
const ACCOUNT_B = listFor('b-only')

function deferred(): {
  promise: Promise<ModelList>
  resolve: (list: ModelList) => void
  reject: (error: Error) => void
} {
  let resolve!: (list: ModelList) => void
  let reject!: (error: Error) => void
  const promise = new Promise<ModelList>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** The holder over a bridge whose `modelList` answers with `read`, and whose writes are inert. */
function holderOver(read: () => Promise<ModelList>): ReturnType<typeof createModelLists> {
  return createModelLists(() => ({
    modelList: read,
    addHandAddedModel: () => Promise.resolve([]),
    deleteHandAddedModel: () => Promise.resolve([]),
  }))
}

/** What the screen holds for Claude's list in `work` — the answer, or `undefined`. */
function shownIn(lists: ReturnType<typeof createModelLists>): ModelList | undefined {
  const held = lists.held('claude', 'work')
  return held?.state === 'answered' ? held.list : undefined
}

describe('293 §5 · an answer applies only while it still owns the profile', () => {
  it('a probe from before the credential changed cannot replace the one from after it', async () => {
    const first = deferred()
    const second = deferred()
    const answers = [first, second]
    let handedOut = 0
    const lists = holderOver(() => answers[handedOut++]!.promise)

    // P1, under account A.
    const p1 = lists.read('claude', 'work', { once: true })
    // The credential gesture: the host forgets its memo, the screen forgets its answer, and asks
    // again. ⛔ P1 is still in flight the whole time.
    lists.forget('work')
    const p2 = lists.read('claude', 'work', { once: true })

    // ⚑ **P2 first, which is the interleaving the finding needs** — a re-probe that answers quickly
    // while the pre-auth one is still waiting on a provider child that was slow to start.
    second.resolve(ACCOUNT_B)
    await p2
    expect(shownIn(lists), 'the new account’s menu never arrived').toEqual(ACCOUNT_B)

    // …and now the ghost answers.
    first.resolve(ACCOUNT_A)
    await p1

    // Not `ACCOUNT_A`: the account the person had just signed out of.
    expect(shownIn(lists), 'a pre-auth probe replaced the re-probed menu').toEqual(ACCOUNT_B)
    expect(handedOut, 'the second probe was never started — nothing was raced').toBe(2)
  })

  it('asks once per profile, because asking spawns a provider child', async () => {
    // A re-render must not be a probe.
    let asked = 0
    const lists = holderOver(() => {
      asked += 1
      return Promise.resolve(ACCOUNT_A)
    })

    await lists.read('claude', 'work', { once: true })
    await lists.read('claude', 'work', { once: true })
    await lists.read('claude', 'work')

    expect(asked, 'a repeated ask started a second provider child').toBe(1)
    expect(shownIn(lists)).toEqual(ACCOUNT_A)
  })

  it('⛔ a credential change with NO replacement probe still disowns the one in flight', async () => {
    // ⚠️ The half a bump-on-ask-only fix would miss. The screen re-asks about profiles a surface is
    // SHOWING; a credential change on any other profile leaves P1 free to land its pre-auth answer
    // minutes later, into a profile the app has deliberately forgotten.
    const stale = deferred()
    const lists = holderOver(() => stale.promise)

    const p1 = lists.read('claude', 'work', { once: true })
    lists.forget('work') // nothing started in its place
    stale.resolve(ACCOUNT_A)
    await p1

    expect(
      lists.held('claude', 'work'),
      'a forgotten profile was given an answer anyway',
    ).toBeNull()
  })

  it('⚠️ a probe that THREW is not retried, and does not block the next credential gesture', async () => {
    // Both halves of 058's refusal, unchanged: a failed probe is asked once by the screen, and
    // `forget` is what makes it askable again — which is the only reason a failed menu is not
    // permanent.
    let asked = 0
    let answer: () => Promise<ModelList> = () => {
      asked += 1
      return Promise.reject(new Error('the provider would not start'))
    }
    const lists = holderOver(() => answer())

    await lists.read('claude', 'work', { once: true })
    answer = () => Promise.resolve(ACCOUNT_A)
    await lists.read('claude', 'work', { once: true })
    expect(asked, 'a failed probe was retried on the next ask').toBe(1)
    expect(shownIn(lists)).toBeUndefined()

    lists.forget('work')
    answer = () => Promise.resolve(ACCOUNT_B)
    await lists.read('claude', 'work', { once: true })
    expect(shownIn(lists), 'a credential gesture could not revive a failed menu').toEqual(ACCOUNT_B)
  })
})

describe('a login refresh retains the last model answer while disowning older requests', () => {
  it('retains rows while refreshing and never lets the pre-login request win', async () => {
    const old = deferred()
    const fresh = deferred()
    let read = () => Promise.resolve(ACCOUNT_A)
    const lists = holderOver(() => read())
    await lists.read('claude', 'work')
    read = () => old.promise
    const obsolete = lists.reread()
    await Promise.resolve()
    lists.forget('work', { retainAnswered: true })
    expect(shownIn(lists)).toEqual(ACCOUNT_A)
    expect(lists.readiness('claude', 'work')).toEqual({ state: 'pending' })
    expect(lists.choices('claude', 'work')).toBeNull()
    read = () => fresh.promise
    const current = lists.reread()
    expect(lists.held('claude', 'work')).toMatchObject({ state: 'answered', refreshing: true })
    fresh.resolve(ACCOUNT_B)
    await current
    expect(shownIn(lists)).toEqual(ACCOUNT_B)
    old.resolve(ACCOUNT_A)
    await obsolete
    expect(shownIn(lists)).toEqual(ACCOUNT_B)
    expect(lists.held('claude', 'work')).not.toMatchObject({ refreshing: true })
  })

  it('replaces retained rows with the authoritative empty answer', async () => {
    const fresh = deferred()
    let read = () => Promise.resolve(ACCOUNT_A)
    const lists = holderOver(() => read())
    await lists.read('claude', 'work')
    lists.forget('work', { retainAnswered: true })
    read = () => fresh.promise
    const current = lists.reread()
    expect(shownIn(lists)).toEqual(ACCOUNT_A)
    fresh.resolve({ ...ACCOUNT_B, models: [] })
    await current
    expect(shownIn(lists)?.models).toEqual([])
    expect(lists.held('claude', 'work')).not.toMatchObject({ refreshing: true })
  })
})

it('settles a failed forced refresh without promoting retained choices to current readiness', async () => {
  const fresh = deferred()
  let read = () => Promise.resolve(ACCOUNT_A)
  const lists = holderOver(() => read())
  await lists.read('claude', 'work')
  lists.forget('work', { retainAnswered: true })
  read = () => fresh.promise
  const current = lists.reread()
  fresh.reject(new Error('Fictional refresh failed'))
  await current
  expect(shownIn(lists)).toEqual(ACCOUNT_A)
  expect(lists.held('claude', 'work')).not.toMatchObject({ refreshing: true })
  expect(lists.readiness('claude', 'work')).toMatchObject({ state: 'settled', ready: null })
  expect(lists.choices('claude', 'work')).toBeNull()
})

it('settles another profile when ordinary forget disowns its pending catalogue request', async () => {
  const pending = deferred()
  let calls = 0
  let read = () => Promise.resolve(ACCOUNT_A)
  const lists = holderOver(() => {
    calls++
    return read()
  })
  await lists.read('claude', 'alpha')
  await lists.read('claude', 'beta')
  read = () => pending.promise
  const obsolete = lists.reread()
  await Promise.resolve()
  expect(calls).toBe(4)
  expect(lists.held('claude', 'beta')).toMatchObject({ refreshing: true })
  lists.forget('alpha')
  await lists.read('claude', 'beta')
  expect(lists.held('claude', 'alpha')).toBeNull()
  expect(lists.held('claude', 'beta')).not.toMatchObject({ refreshing: true })
  expect(lists.readiness('claude', 'beta').state).toBe('settled')
  expect(calls).toBe(4)
  pending.resolve(ACCOUNT_B)
  await obsolete
  expect(lists.held('claude', 'beta')).toMatchObject({ state: 'answered', list: ACCOUNT_A })
  expect(lists.readiness('claude', 'beta').state).toBe('settled')
})

it('refreshes a retained answer without replacing another profile’s unavailable catalogue', async () => {
  let read = () => Promise.resolve(ACCOUNT_A)
  let calls = 0
  const lists = holderOver(() => {
    calls++
    return read()
  })
  await lists.read('claude', 'alpha')
  read = () =>
    Promise.resolve({
      ...ACCOUNT_B,
      models: [],
      notAsked: {
        ok: false as const,
        reason: 'refused' as const,
        detail: 'Fictional catalogue unavailable.',
      },
    })
  await lists.read('claude', 'beta')
  expect(lists.held('claude', 'alpha')).toEqual({ state: 'answered', list: ACCOUNT_A })
  const unavailable = lists.held('claude', 'beta')
  expect(unavailable).toMatchObject({
    state: 'answered',
    list: { notAsked: { reason: 'refused' } },
  })
  lists.forget('alpha', { retainAnswered: true })
  read = () => Promise.resolve(ACCOUNT_B)
  await lists.reread()
  expect(lists.held('claude', 'alpha')).toEqual({ state: 'answered', list: ACCOUNT_B })
  expect(lists.held('claude', 'beta')).toEqual(unavailable)
  expect(lists.readiness('claude', 'alpha').state).toBe('settled')
  expect(calls).toBe(3)
})

it('does not retire a different provider while refreshing a provider-scoped login', async () => {
  const other = deferred()
  let read = () => Promise.resolve(ACCOUNT_A)
  const lists = holderOver(() => read())
  await lists.read('claude', 'work')
  read = () => other.promise
  const pending = lists.read('codex', 'work')
  lists.forget('work', { retainAnswered: true, provider: 'claude' })
  read = () => Promise.resolve(ACCOUNT_B)
  await lists.reread('claude')
  expect(lists.readiness('codex', 'work').state).toBe('pending')
  other.resolve({ ...ACCOUNT_A, provider: 'codex' })
  await pending
  expect(lists.held('codex', 'work')).toMatchObject({
    state: 'answered',
    list: { provider: 'codex' },
  })
  expect(lists.readiness('codex', 'work').state).toBe('settled')
  expect(shownIn(lists)).toEqual(ACCOUNT_B)
})
