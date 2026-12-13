import type { PersistedEventInfo } from '../src/shared/conversation-events'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
// 🔴 **623 · FIVE of the six readers of this clause in this file are NEGATIVES** (`HO-095` §2), and
// four of them are about a hand-over — the exact hypothesis that section raises. ⛔ They were aimed
// at the word `gap`, which `623` reworded out of the app; ⚠️ aimed at the export, a rewording moves
// them instead of leaving them green over a claim they had stopped being able to make.
import { NOT_REACHED_THIS_WINDOW } from '../src/renderer/src/lib/session-record'
import { ended, fakeBridge, hello, reply } from './lib/session-store-double'

/**
 * Drive multiple sessions through the store without components, a DOM or a provider.
 * These cases exercise routing, buffering and ordinal continuity independently of rendering.
 */

/**
 * ⛔ **296 · which word a BROKEN CHANNEL gets, per verb — and this block exists because a mutation
 * measured that nothing checked it.** `mutations.py` M17 flips the child-state catch from
 * `unreachable` to `unknown-agent`; the row was applied and all three projects stayed GREEN, so the
 * distinction the store's own comment argues for was protected by nothing at all.
 *
 * ⚠️ **The two words are not interchangeable and that is the whole point.** `unknown-agent` says
 * this session's LEDGER has no such child — a claim about our own record. `unreachable` says the
 * provider was asked and did not answer. A bridge that threw supports the second and not the first,
 * and printing the first would blame the ledger for a broken pipe.
 */

describe('296 · a channel that failed is not a fact about the child', () => {
  const throwing = (): ReturnType<typeof fakeBridge> => {
    const bridge = fakeBridge()
    bridge.readChildState = async () => {
      throw new Error('the bridge is gone')
    }
    bridge.sendToChild = async () => {
      throw new Error('the bridge is gone')
    }
    bridge.readChildWork = async () => {
      throw new Error('the bridge is gone')
    }
    return bridge
  }

  it('⛔ a thrown bridge is `unreachable` for BOTH child verbs', async () => {
    const store = createSessionStore(throwing())
    expect(await store.readChildState('sess_1', 'agent_1')).toEqual({
      ok: false,
      reason: 'unreachable',
    })
    expect(await store.sendToChild('sess_1', 'agent_1', 'hello')).toEqual({
      ok: false,
      reason: 'unreachable',
    })
  })

  it('⚑ …and STILL `unknown-agent` for the file read beside them — the paired negative', async () => {
    // ⚠️ The 112 ruling, unchanged and now pinned against its neighbour: a channel that failed says
    // nothing about a FILE, so the refusal that claims nothing about disk is the honest one there.
    // Without this half, both catches could be collapsed onto one word and nothing would notice.
    const store = createSessionStore(throwing())
    expect(await store.readChildWork('sess_1', { part: 'transcript', agentId: 'agent_1' })).toEqual(
      {
        ok: false,
        reason: 'unknown-agent',
      },
    )
  })

  it('the paired positive: a bridge that answers is passed through untouched', async () => {
    const store = createSessionStore(fakeBridge())
    expect(await store.readChildState('sess_1', 'agent_1')).toEqual({
      ok: false,
      reason: 'not-live',
    })
  })
})

describe('the session store', () => {
  it('keeps two conversations at once, each with its own transcript', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)

    const first = (await store.create({ provider: 'claude' })) ?? ''
    const second = (await store.create({ provider: 'codex' })) ?? ''
    expect(first).not.toBe(second)

    bridge.__emit(first, 0, hello('to the first'))
    bridge.__emit(second, 0, hello('to the second'))
    bridge.__emit(second, 1, reply('answering the second'))

    // Each session's events land in its own transcript and nowhere else.
    expect(store.get(first)?.transcript.items.map((item) => 'text' in item && item.text)).toEqual([
      'to the first',
    ])
    expect(store.get(second)?.transcript.items.map((item) => 'text' in item && item.text)).toEqual([
      'to the second',
      'answering the second',
    ])
    await nextTick()
    expect(store.live.value.map((record) => record.sessionId)).toEqual([first, second])
    store.dispose()
  })

  it('never asks the host to reopen something it is already running', async () => {
    // This is the "session is already open" error, gone by construction: the store answers from
    // what it already holds instead of asking.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''

    const again = await store.resume(id)

    expect(again).toBe(id)
    expect(bridge.__calls.filter((call) => call.startsWith('resume:'))).toEqual([])
    expect(store.launchError.value).toBeNull()
    store.dispose()
  })

  it('holds events that arrive before the host has said what the session is', async () => {
    // The provider starts talking the moment it is spawned, which can be before `createSession`
    // resolves. Those events are the beginning of the conversation, not noise.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)

    // Two sessions opening at once, one of them already streaming.
    bridge.__emit('sess_1', 0, hello('said before we were told'))
    bridge.__emit('sess_2', 0, hello('the other one, also early'))

    await store.create({ provider: 'claude' }) // becomes sess_1
    await store.create({ provider: 'codex' }) // becomes sess_2

    expect(store.get('sess_1')?.transcript.items.map((i) => 'text' in i && i.text)).toEqual([
      'said before we were told',
    ])
    // The old single-session code cleared one shared buffer on every start; the second session's
    // opening events would have gone with it.
    expect(store.get('sess_2')?.transcript.items.map((i) => 'text' in i && i.text)).toEqual([
      'the other one, also early',
    ])
    store.dispose()
  })

  it('continues the ordinals across a resume, so the seam raises no gap', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__history.set('sess_old', [
      { ordinal: 0, at: 1_000, event: hello('what did we say?') },
      { ordinal: 1, at: 2_000, event: reply('this') },
      {
        ordinal: 2,
        at: 3_000,
        event: {
          type: 'session',
          state: 'ended',
          ref: { provider: 'claude', sessionId: 'x', cwd: '/w', rotation: 0 },
        },
      },
    ])

    await store.resume('sess_old')
    // The live stream carries on from where the recording stopped.
    bridge.__emit('sess_old', 3, reply('and now this'))

    const items = store.get('sess_old')?.transcript.items ?? []
    expect(items.map((item) => 'text' in item && item.text)).toEqual([
      'what did we say?',
      'this',
      // ⚑ **D-017b · no `session ended` notice** — whether a process runs is never said (`05` rule
      // 5), so the replay's ending draws nothing between the two lives.
      'and now this',
    ])
    // A hole would have been folded in as an error notice; there is none.
    expect(
      items.some((item) => item.kind === 'notice' && item.text.includes(NOT_REACHED_THIS_WINDOW)),
    ).toBe(false)
    // …and it is usable again rather than still reading as the ended session it was.
    expect(store.get('sess_old')?.transcript.ended).toBe(false)
    store.dispose()
  })

  /**
   * ## An attached conversation never stopped, so nothing in it may be declared finished (100)
   *
   * ⚠️ **653 · of its RUNNING life.** An attached hand-over whose running life was itself a reopen
   * carries `liveFrom`, and the life before it IS corrected there — see
   * `a-woken-conversation-drawn-as-ended.test.ts`. The fixture below has no earlier life, which is
   * the case this section is about.
   *
   * `markReopened` says, in its own words, *"the only true one on reopen is that nothing is
   * running"*: it settles every pending card, clears the activity, stops the running sub-agents and
   * closes the open tool calls. That is right for a RECORDING being reopened and wrong for a
   * session the host never stopped — and the difference is the whole reason `attachOpen` is not
   * just `resume` under another name.
   *
   * Driven as an A/B against the SAME history, because that is the only way to show the difference
   * is the code path rather than the fixture.
   */
  const stillWaiting = (): PersistedEventInfo[] => [
    { ordinal: 0, at: 1_000, event: hello('run it') },
    // ⚠️ **A tool call with no result — a tool that is RUNNING** (review sweep). The invariant names
    // three things an attached session keeps: an answerable card, a running tool, and a running
    // sub-agent. Testing only the card would leave `stopOpenToolCalls` — which `markReopened` also
    // calls — unpinned, and it is the one that draws a working tool as finished.
    {
      ordinal: 1,
      at: 1_500,
      event: { type: 'tool_call', id: 'call_live', name: 'Bash', summary: 'sleep 30' },
    },
    {
      ordinal: 2,
      at: 2_000,
      event: {
        type: 'permission_request',
        id: 'req_live',
        kind: 'command',
        action: 'run a command',
        detail: 'ls',
        scope: {
          cwd: '/work',
          paths: [],
          networkHosts: [],
          persistence: 'once',
          amendments: [],
          availableDecisions: ['allow', 'deny'],
          underDisclosed: false,
        },
      },
    },
  ]

  it('leaves an attached conversation still waiting on the question it is waiting on', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__history.set('sess_live', stillWaiting())
    bridge.__held.add('sess_live')

    expect(await store.attachOpen()).toEqual(['sess_live'])

    const items = store.get('sess_live')?.transcript.items ?? []
    const card = items.find((item) => item.kind === 'permission')
    // Still answerable: this agent is sitting in front of the user right now waiting for a click.
    expect(card).toMatchObject({ outcome: null })
    expect(card && 'note' in card && card.note).toBeFalsy()
    // …and the tool it is running is still running, not drawn as one that died with a past life.
    const tool = items.find((item) => item.kind === 'tool')
    expect(tool).toBeDefined()
    expect(tool && 'unfinished' in tool && tool.unfinished).toBeFalsy()
    // …and the epoch that would have made a re-fold settle both of them later was never written.
    expect(store.get('sess_live')?.liveFrom).toBeNull()
    store.dispose()
  })

  it('does not fold an event twice when it is both buffered and in the replayed page', async () => {
    // ⚠️ **Found in review.** The host writes an event to the ledger and THEN pushes it to the
    // sink, so an event that arrives while the hand-over is in flight is already inside the history
    // the host read — and the buffer holds it too, because this record has no `meta` yet. Applied
    // twice, `acceptEvent` folds the duplicate in AND reports a gap, because the ordinal it gets is
    // not the one it is waiting for. Only a LIVE hand-over can produce this; a stopped conversation
    // emits nothing mid-resume, which is why the resume path never met it.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__history.set('sess_live', [
      { ordinal: 0, at: 1_000, event: hello('run it') },
      { ordinal: 1, at: 2_000, event: reply('the reply that must appear once') },
    ])
    bridge.__held.add('sess_live')

    const attaching = store.attachOpen()
    // Delivered before the answer comes back — the same ordinal the page above already carries.
    bridge.__emit('sess_live', 1, reply('the reply that must appear once'), 2_000)
    await attaching

    const items = store.get('sess_live')?.transcript.items ?? []
    const replies = items.filter(
      (item) => 'text' in item && item.text === 'the reply that must appear once',
    )
    expect(replies).toHaveLength(1)
    // …and no hole was invented, which is the second half of the same mistake.
    expect(
      items.some((item) => item.kind === 'notice' && item.text.includes(NOT_REACHED_THIS_WINDOW)),
    ).toBe(false)
    // Non-vacuity: the page really was replayed, so this is not passing over an empty transcript.
    expect(items.some((item) => 'text' in item && item.text === 'run it')).toBe(true)
    store.dispose()
  })

  it('a SECOND hand-over for a session already taken is refused, and costs it nothing (149)', async () => {
    // ⛔ **The other half of the guard 149 narrowed, and nothing pinned it — M26 came back green.**
    // Reconciliation runs on its own the moment a store is built and a click can be in the air at
    // the same time, so two hand-overs for one conversation can both be in flight. The second must
    // stop: `openWindow` clears the record before it replays, so re-adopting throws away every live
    // event folded since the first one — the busiest conversations losing the most.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__history.set('sess_live', [{ ordinal: 0, at: 1_000, event: hello('run it') }])
    bridge.__held.add('sess_live')

    expect(await store.resume('sess_live')).toBe('sess_live') // the click gets there first
    bridge.__emit('sess_live', 1, reply('and this arrived after the hand-over'), 2_000)

    // …and the reconciliation lands afterwards, offering the same conversation again.
    expect(await store.attachOpen()).toEqual([]) // it reports taking nothing, because it took nothing

    const items = store.get('sess_live')?.transcript.items ?? []
    expect(items.some((item) => 'text' in item && item.text === 'run it')).toBe(true)
    expect(
      items.some((item) => 'text' in item && item.text === 'and this arrived after the hand-over'),
    ).toBe(true)
    store.dispose()
  })

  it('never reports a reopen this window cannot show — the claim needs a source (149, 039)', async () => {
    // ⛔ **148 H1's other half.** `resume` used to return the id the moment the round trip resolved,
    // whatever the window had done with it, which is how a refused adoption was reported as a
    // reopened conversation. The question it answers now is "is this conversation open HERE".
    //
    // Two reopens in flight for one session take the same record (`slot` returns it). The one that
    // FAILS no longer deletes it while the other is out (card 611: one rule for every hand-over), so
    // the survivor adopts a record the map still holds: it is open here, and it is reported.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const real = bridge.resume
    let release: (() => void) | null = null
    let call = 0
    bridge.resume = (input) => {
      call += 1
      // The first press is held open; the second is refused while it waits.
      if (call === 1) return new Promise((resolve) => (release = () => resolve(real(input))))
      return Promise.reject(new Error('the host said no'))
    }

    const held = store.resume('sess_x')
    expect(await store.resume('sess_x')).toBeNull() // refused, and the record stays for the other
    release!()

    expect(await held).toBe('sess_x')
    expect(store.isLive('sess_x')).toBe(true)
    expect(store.live.value.map((record) => record.sessionId)).toContain('sess_x')
    store.dispose()
  })

  it('settles the same card when the conversation is REOPENED, which is the difference', async () => {
    // ⚠️ **The other half of the A/B, and without it the test above is just an assertion that a
    // card is unsettled — which would pass against a build where nothing was ever settled at all.**
    // 085's rule stands for a genuine reopen: the buttons reach a new adapter that has never heard
    // of the id, so offering them is offering to act on the past.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__history.set('sess_old', stillWaiting())

    await store.resume('sess_old')

    const items = store.get('sess_old')?.transcript.items ?? []
    const card = items.find((item) => item.kind === 'permission')
    expect(card && 'note' in card && card.note).toContain('when this conversation was last open')
    // …and the tool really is marked as having died with the session it belonged to.
    const tool = items.find((item) => item.kind === 'tool')
    expect(tool && 'unfinished' in tool && tool.unfinished).toBe(true)
    expect(store.get('sess_old')?.liveFrom).not.toBeNull()
    store.dispose()
  })

  it('reports a gap rather than pretending the conversation is whole', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''

    bridge.__emit(id, 0, hello('one'))
    bridge.__emit(id, 5, reply('five'))

    const items = store.get(id)?.transcript.items ?? []
    expect(
      items.some((item) => item.kind === 'notice' && item.text.includes(NOT_REACHED_THIS_WINDOW)),
    ).toBe(true)
    store.dispose()
  })

  it('drops a session from the open list when it ends, and leaves the others alone', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const first = (await store.create({ provider: 'claude' })) ?? ''
    const second = (await store.create({ provider: 'codex' })) ?? ''

    // ⚑ The ledger holds what the host sent — the page a look draws the record from (D-017b).
    bridge.__history.set(first, [{ ordinal: 0, at: 1_700_000_000_000, event: ended }])
    bridge.__emit(first, 0, ended)
    await nextTick()

    expect(store.live.value.map((record) => record.sessionId)).toEqual([second])
    // ⚑ **D-017b · its fold ended, so it is looked at again** — drawn from its ledger, `recorded`,
    // in the same view, rather than kept as the ended life's record.
    await vi.waitFor(() => {
      expect(bridge.__calls).toContain(`look:${first}`)
      expect(store.get(first)?.meta).toMatchObject({ handover: 'recorded' })
    })
    // It is not forgotten — the record stays, so a chat you close does not vanish while you are
    // still reading it. A message sent from it continues it.
    expect(store.get(first)?.phase).toBe('recorded')
    expect(store.get(first)?.transcript.ended).toBe(true)
    // The record is still here, which is what lets the screen keep showing a chat you just
    // closed instead of blanking it mid-read.
    expect(store.get(first)).not.toBeNull()
    expect(store.isLive(first)).toBe(false)
    store.dispose()
  })

  it('⚑ a recorded conversation let go tells the host this window stopped looking at it; one still held does not', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = 'sess_recorded'
    bridge.__history.set(id, [{ ordinal: 0, at: 1_700_000_000_000, event: ended }])
    expect(await store.look(id)).toBe(id)
    expect(store.get(id)?.phase).toBe('recorded')

    // ⛔ Held while a look at it is out: it is not let go, so the host is told nothing.
    const again = store.look(id, 'again')
    store.forget(id)
    expect(bridge.__calls).not.toContain(`stopLooking:${id}`)
    await again

    // ⚑ Let go: the host is told, once.
    store.forget(id)
    expect(store.get(id)).toBeNull()
    expect(bridge.__calls.filter((call) => call === `stopLooking:${id}`)).toHaveLength(1)
    store.dispose()
  })

  /**
   * ## Close and reopen the same record
   *
   * ⛔ **The premises were split and that is why nothing caught it.** Resume was tested on a virgin
   * record, close was tested on its own, and no test did both to one record — so a guard that read
   * *"already adopted"* off `meta` alone, and therefore refused to re-adopt a record whose life had
   * ENDED, satisfied every assertion in this file while stranding a live provider child behind a
   * conversation the window called over. The only way out was reloading the window, which works
   * because a fresh renderer holds no already-adopted record.
   *
   * ⚑ **It was never the sign-in button's bug.** Any close-then-reopen inside one window took this
   * path; the amber remedy is simply the first thing that does both in one gesture.
   */
  it('close then resume on the SAME record leaves the conversation OPEN and visible (149)', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, hello('what did we say?'))
    // What the host will hand back: this conversation's ledger, ending where it stopped.
    bridge.__history.set(id, [
      { ordinal: 0, at: 1_000, event: hello('what did we say?') },
      {
        ordinal: 1,
        at: 2_000,
        event: {
          type: 'session',
          state: 'ended',
          ref: { provider: 'claude', sessionId: 'x', cwd: '/w', rotation: 0 },
        },
      },
    ])

    expect(await store.close(id)).toBe(true)
    expect(store.isLive(id)).toBe(false) // the premise: an adopted record that has ended

    expect(await store.resume(id)).toBe(id)

    // ⛔ The four ways the failure showed itself, each asserted rather than inferred from one flag.
    expect(store.get(id)?.phase).toBe('open')
    expect(store.isLive(id)).toBe(true)
    expect(store.live.value.map((record) => record.sessionId)).toContain(id)
    expect(store.get(id)?.control.ended).toBe(false) // …and the composer is usable again

    // ⚠️ **And the previous life was not folded in twice.** 064 measured exactly that — "a
    // three-message conversation closed and reopened rendered six messages" — and `openWindow`
    // clearing the record first is what keeps re-adoption safe.
    const items = store.get(id)?.transcript.items ?? []
    expect(items.filter((item) => 'text' in item && item.text === 'what did we say?')).toHaveLength(
      1,
    )
    store.dispose()
  })

  /**
   * 🔴 **The sentence 239 called the most trust-eroding thing in the running app** (242 §3).
   *
   * ⛔ **What a person sees, twice per Codex Resume**: *"event stream gap: expected ordinal 108, got
   * 111"*, then *"expected ordinal 135, got 138"* — printed into the ordinary conversation, in
   * 239's words *"an intact-looking transcript announcing that it may not be intact."*
   *
   * ## ⛔ Measured before it was fixed, and the sentence is TRUE
   *
   * ⚑ **The ledger is whole.** `deliver` takes the ordinal, writes the row, and only then pushes to
   * the sink — so every one of the missing events is on disk, in order, and `assertGapFree` over the
   * session's ledger passes. ⚠️ **What is missing is what the RENDERER kept**, and this is where it
   * goes:
   *
   *  1. The host reads the history page and takes `startingOrdinal` **before** `runtime.resume`.
   *  2. `register` starts the pump, so the new life's first events are sent to the sink
   *     immediately — while the `resume` IPC answer is still travelling back to this window.
   *  3. ⛔ **The listener folded them**, because the routing test was `record?.meta` and a reopened
   *     conversation's record HAS `meta` — it is the record the previous life left behind.
   *  4. `replayInto` then clears the window and re-anchors `nextOrdinal` to the page, which ENDS
   *     BEFORE those events. They are gone, and the next live event is reported as a gap.
   *
   * 🔴 **So the notice is not the bug; it is the only honest thing in the sequence.** It is
   * correctly reporting a hole that was really there, and the repair is to stop making the hole —
   * `earlyEvents` and `adoptSession`'s drain, which already exist for exactly this, simply were not
   * reachable on the one path where a record already had `meta`.
   *
   * ⚠️ **Three, both times, because three is what Codex emits between register and the answer.**
   * The number is a property of the provider's opening, not of the mechanism.
   */
  it('🔴 events that land WHILE the reopen is in flight are kept, not dropped (242 §3, 239)', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, hello('what did we say?'))
    bridge.__history.set(id, [
      { ordinal: 0, at: 1_000, event: hello('what did we say?') },
      {
        ordinal: 1,
        at: 2_000,
        event: {
          type: 'session',
          state: 'ended',
          ref: { provider: 'claude', sessionId: 'x', cwd: '/w', rotation: 0 },
        },
      },
    ])
    expect(await store.close(id)).toBe(true)

    // ⚑ **The race, made deterministic.** The host's pump is running before its answer arrives, so
    // these three are emitted after the history window was snapshotted and before `resume` resolves
    // — which is exactly the ordering `reopenSession` produces and cannot avoid.
    const answer = bridge.resume
    bridge.resume = async (input) => {
      const resumed = await answer(input)
      bridge.__emit(id, 2, reply('first of the new life'))
      bridge.__emit(id, 3, reply('second'))
      bridge.__emit(id, 4, reply('third'))
      return resumed
    }

    expect(await store.resume(id)).toBe(id)
    bridge.__emit(id, 5, reply('and now this'))

    const items = store.get(id)?.transcript.items ?? []
    // ⛔ **No hole reported**, which is the sentence a person was reading…
    expect(
      items.some((item) => item.kind === 'notice' && item.text.includes(NOT_REACHED_THIS_WINDOW)),
    ).toBe(false)
    // …and the three events it was telling the truth about are ON SCREEN.
    expect(items.map((item) => ('text' in item ? item.text : item.kind))).toEqual([
      'what did we say?',
      // ⚑ D-017b: the previous life's ending draws no `session ended` notice (`05` rule 5).
      'first of the new life',
      'second',
      'third',
      'and now this',
    ])
    store.dispose()
  })

  it('🔴 a SECOND reopen settling first does not un-hold the first one (242 §3, adversarial pass)', async () => {
    /**
     * ⛔ **The hold was a boolean, and two reopens of one session are reachable.**
     *
     * `store.resume` is wired to `@reopen` from both the side rail and the session library, and
     * their re-entrancy guards are separate per-component maps that do not consult each other. So
     * the second press's `finally` lowered the flag while the FIRST was still waiting on the
     * provider — and every event from that moment was folded into the transcript `replayInto` was
     * about to clear. ⚠️ **242 §3's defect, reintroduced by 242 §3's fix**, which is why the hold is
     * a COUNT.
     */
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'claude' })) ?? ''
    bridge.__emit(id, 0, hello('what did we say?'))
    bridge.__history.set(id, [
      { ordinal: 0, at: 1_000, event: hello('what did we say?') },
      {
        ordinal: 1,
        at: 2_000,
        event: {
          type: 'session',
          state: 'ended',
          ref: { provider: 'claude', sessionId: 'x', cwd: '/w', rotation: 0 },
        },
      },
    ])
    expect(await store.close(id)).toBe(true)

    // A slow first reopen, and a fast second one that settles while the first is still out.
    const answer = bridge.resume
    // ⚠️ A no-op rather than `null`: the only assignment is inside a Promise executor, which TS's
    // control flow does not follow, so a nullable would narrow to `null` at the call below.
    let releaseFirst = (): void => {}
    let call = 0
    bridge.resume = async (input) => {
      call += 1
      if (call === 1) {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve
        })
        return await answer(input)
      }
      // The second press is refused by the host — "already opening" — and takes the failure exit,
      // which is the one that must NOT lower a hold it does not own.
      throw new Error('session is already opening')
    }

    const first = store.resume(id)
    const second = store.resume(id)
    await expect(second).resolves.toBeNull()

    // ⛔ The events the new life emits WHILE the first reopen is still in flight.
    bridge.__emit(id, 2, reply('first of the new life'))
    bridge.__emit(id, 3, reply('second'))
    bridge.__emit(id, 4, reply('third'))
    releaseFirst()
    expect(await first).toBe(id)
    bridge.__emit(id, 5, reply('and now this'))

    const items = store.get(id)?.transcript.items ?? []
    expect(
      items.some((item) => item.kind === 'notice' && item.text.includes(NOT_REACHED_THIS_WINDOW)),
    ).toBe(false)
    expect(items.map((item) => ('text' in item ? item.text : item.kind))).toEqual([
      'what did we say?',
      // ⚑ D-017b: the previous life's ending draws no `session ended` notice (`05` rule 5).
      'first of the new life',
      'second',
      'third',
      'and now this',
    ])
    store.dispose()
  })
})
