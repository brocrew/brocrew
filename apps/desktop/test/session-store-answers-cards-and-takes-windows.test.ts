import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { answerToForward } from '@brobot2/runtime'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import { sessionPanel } from '../src/renderer/src/lib/session-panel'
import type {
  ProviderAnswerAck,
  ResumedSession,
  UserInputResponse,
} from '../src/shared/runtime-ipc'
import { fakeBridge, hello } from './lib/session-store-double'
import { deferred } from './helpers/test-timing'

/**
 * The renderer's session store, continued: answering a card, a refusal that did not consume
 * the request, and a window that takes a running conversation. Split from `session-store.test.ts`
 * with the same describe name, so every test name is unchanged.
 */

describe('the session store', () => {
  /**
   * **146 §1 · which mark a refusal gets, and why it is not one mark.**
   *
   * ⛔ The defect 145 HIGH 1 measured: every failed response went through `markRequestFailed`,
   * which writes `note`, and any note makes a card settled and non-awaiting. The adapters refuse an
   * unusable answer BEFORE it takes the broker slot — the request is still pending, and
   * `RuntimeHost` says so — so the card lost its buttons while the provider went on waiting.
   *
   * ⚑ **The bridge here is faithful rather than canned.** It runs the real `answerToForward` — the
   * same function both adapters call — over the question the card actually holds, and translates
   * its verdict exactly as `RuntimeHost.refusalOf` does. So the refusal below is DERIVED from a
   * whitespace-only option label, not asserted into existence.
   */
  describe('a refusal that did not consume the request (146 §1)', () => {
    /** The host's own sentences, verbatim — see `RuntimeHost.refusalOf`. */
    const NOT_USABLE = 'that answer cannot be sent: every question needs one that says something'
    const NOT_PENDING = 'the agent is no longer waiting for an answer to this'

    /**
     * ⚑ **The seam with `dom/user-input-refusal.dom.test.ts`.** That test presses the chip and the
     * Answer button on a real card and asserts the payload it emits is exactly `{q0: ['   ']}`;
     * this one takes that value on. Neither half is hand-waved and the value is literal in both.
     */
    const CLICKED = { q0: ['   '] }
    const QUESTIONS = [
      {
        id: 'q0',
        prompt: 'Which one?',
        options: [{ label: '   ' }, { label: 'the real one' }],
        multiSelect: true,
      },
    ]

    const openQuestion = async (): Promise<{
      bridge: ReturnType<typeof fakeBridge>
      store: ReturnType<typeof createSessionStore>
      id: string
    }> => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      const id = (await store.create({ provider: 'claude' })) ?? ''
      bridge.__emit(id, 0, {
        type: 'user_input_request',
        id: 'toolu_1',
        prompt: 'AskUserQuestion',
        questions: QUESTIONS,
      })
      return { bridge, store, id }
    }

    const cardOf = (
      store: ReturnType<typeof createSessionStore>,
      id: string,
    ): { note: string | null; refused: string | null } => {
      const item = store.get(id)?.transcript.items.find((i) => i.kind === 'userInput')
      expect(item, 'the question card is in the transcript').toBeDefined()
      return item?.kind === 'userInput' ? item : { note: null, refused: null }
    }

    it('says why ON the card and leaves every control alive', async () => {
      const { bridge, store, id } = await openQuestion()
      // The host's own composition: the shared rule decides, `refusalOf` translates.
      bridge.respondUserInput = async ({ response }) => {
        const forward = answerToForward(
          QUESTIONS,
          response.kind === 'answer' ? response.answers : {},
        )
        return forward.forwardable
          ? { outcome: 'taken' }
          : { outcome: 'refused', reason: NOT_USABLE, stillOpen: true }
      }

      await store.respondUserInput(id, 'toolu_1', { kind: 'answer', answers: CLICKED })

      expect(cardOf(store, id).refused).toBe(NOT_USABLE)
      // ⛔ **THE DEFECT.** A note here is what removed Answer and Reject and unfroze the composer.
      expect(cardOf(store, id).note).toBeNull()
      // Still counted as waiting, which is the value `ConversationPane` freezes the composer on.
      expect(sessionPanel(store.get(id)!.control).waiting).toBe(1)
      // …and answerable a second time: the in-flight guard came back off (064).
      expect(store.get(id)?.requests.get('toolu_1')?.sent).toBe(false)
      // No red banner three paragraphs away from the card (085): a refusal is not a session fault.
      expect(store.get(id)?.error).toBeNull()
      store.dispose()
    })

    it('…and a refusal that DID consume it still settles the card', async () => {
      // The paired positive. Without it this fix would read as "no refusal ever settles anything",
      // and a card offering buttons for a request nobody is waiting on is the same lie inverted.
      const { bridge, store, id } = await openQuestion()
      bridge.respondUserInput = async () => ({
        outcome: 'refused',
        reason: NOT_PENDING,
        stillOpen: false,
      })

      await store.respondUserInput(id, 'toolu_1', { kind: 'answer', answers: CLICKED })

      expect(cardOf(store, id).note).toBe(NOT_PENDING)
      expect(cardOf(store, id).refused).toBeNull()
      expect(sessionPanel(store.get(id)!.control).waiting).toBe(0)
      store.dispose()
    })

    it('…and a fault nobody classified leaves it LIVE (473 reverses 146 here)', async () => {
      // 🔴 **The ruling this test pinned is reversed, and `469` is why.** It used to read *"an
      // unclassified throw says nothing about whether the request was consumed, so leaving the card
      // live on a guess is worse than settling it with the reason on it"*, and it settled the card.
      //
      // ⛔ **`469` drove the ordinary takeover-then-permission path and measured the cost of that
      // guess**: the window drew *Not answered* with actions, pending, panel and live all zero
      // while the child's ledger held zero `user_decision` rows and the provider sat on
      // `waiting_permission`. ⚠️ **The two wrong guesses are not the same size.** A live card on a
      // request that has gone costs ONE press — the host answers `not-pending`, `AnswerAck`
      // classifies it, and the case below settles it in the host's own words. A settled card on a
      // request that is still waiting costs the conversation, and no gesture recovers it.
      const { bridge, store, id } = await openQuestion()
      bridge.respondUserInput = () => Promise.reject(new Error('the pipe closed'))

      await store.respondUserInput(id, 'toolu_1', { kind: 'answer', answers: CLICKED })

      expect(cardOf(store, id).refused).toBe('answer not sent. Send it again.')
      expect(store.get(id)?.error).toContain('the pipe closed')
      expect(cardOf(store, id).note).toBeNull()
      expect(sessionPanel(store.get(id)!.control).waiting).toBe(1)
      // ⚑ The in-flight guard came back off, so the person can press again — which is the whole of
      // what makes the live card recoverable rather than a dead one with a sentence on it (064).
      expect(store.get(id)?.requests.get('toolu_1')?.sent).toBe(false)
      // ⛔ **The half this test was missing** (150, 148 L5). It asserted the note ON THE CARD and
      // stopped, so a regression that cleared the session-level error — the red banner, which is
      // the only thing a user reading the top of the pane would see — stayed green. The behaviour
      // was already correct; the test simply did not describe it, which is the same false green
      // 146 LOW 3 kept finding.
      expect(store.get(id)?.error, 'the session says so too, not just the card').toContain(
        'the pipe closed',
      )
      store.dispose()
    })

    it('a late refusal leaves the replacement question and its new answer alone', async () => {
      const { bridge, store, id } = await openQuestion()
      const old = deferred<ProviderAnswerAck>()
      const fresh = deferred<ProviderAnswerAck>()
      const respond = vi.fn().mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
      bridge.respondUserInput = respond
      const response = {
        kind: 'answer',
        answers: { q0: ['the real one'] },
      } satisfies UserInputResponse
      const first = store.respondUserInput(id, 'toolu_1', response, 0)
      bridge.__emit(id, 1, { type: 'request_resolved', id: 'toolu_1' })
      bridge.__emit(id, 2, {
        type: 'user_input_request',
        id: 'toolu_1',
        prompt: 'What about now?',
        questions: QUESTIONS,
      })
      expect(store.get(id)?.requests.get('toolu_1')?.sent).toBeFalsy()

      const second = store.respondUserInput(id, 'toolu_1', response, 2)
      expect(respond).toHaveBeenLastCalledWith(expect.objectContaining({ cardOrdinal: 2 }))
      old.resolve({ outcome: 'refused', reason: NOT_PENDING, stillOpen: false })
      await expect(first).resolves.toBe(NOT_PENDING)
      const record = store.get(id)!
      expect(record.control.items.find((item) => item.ordinal === 2)).toMatchObject({
        note: null,
        refused: null,
      })
      expect(sessionPanel(record.control).waiting).toBe(1)
      expect(record.requests.get('toolu_1')?.sent).toBe(true)
      fresh.resolve({ outcome: 'taken' })
      await expect(second).resolves.toBeNull()
      store.dispose()
    })

    it('a taken answer writes nothing at all — the stream says what happened', async () => {
      // ⚠️ The non-vacuity of all three above: `noteAnswer` returning early on the ordinary path is
      // what keeps a successful answer from acquiring a sentence about a refusal that never was.
      const { store, id } = await openQuestion()

      await store.respondUserInput(id, 'toolu_1', {
        kind: 'answer',
        answers: { q0: ['the real one'] },
      })

      expect(cardOf(store, id).note).toBeNull()
      expect(cardOf(store, id).refused).toBeNull()
      expect(store.get(id)?.requests.get('toolu_1')?.sent).toBe(true)
      store.dispose()
    })
  })

  it('🔴 523 · D-017b · handing one back keeps its record, recorded and looked at again — and a refused one leaves it alone', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const sessionId = await store.claim('sess_1').then(() => 'sess_1')
    expect(store.isLive(sessionId), 'the claim adopted nothing to release').toBe(true)

    const released = await store.release(sessionId)
    // ⛔ **Never drawn as ended.** `421`'s whole subject is that a live conversation must not be,
    // and this one is still running with its provider child and its ledger — what changed is that
    // this window is no longer fed it. ⚑ **D-017b · so the record stays, `recorded`**, and the host
    // is asked to describe it as one this window does not hold: the view a person was reading stays
    // where it is (it was deleted before D-017b).
    expect(store.get(sessionId)?.phase).toBe('recorded')
    expect(store.isLive(sessionId)).toBe(false)
    expect(store.get(sessionId)?.control.ended).toBe(false)
    expect(released.running).toBe('unwatched')
    await vi.waitFor(() => {
      expect(bridge.__calls).toContain(`look:${sessionId}`)
      expect(store.get(sessionId)?.meta).toMatchObject({ handover: 'recorded' })
    })

    // ⚑ **And the pairing, which is the half that matters**: a refused hand-back leaves a
    // conversation this window really does still hold, so letting go of it first would take the
    // pane away from a person who still has it. Same direction as `close`'s *"marking it ended here
    // would hide a live conversation behind an error message."*
    await store.claim(sessionId)
    expect(store.isLive(sessionId), 'the second claim took nothing').toBe(true)
    bridge.release = () => Promise.reject(new Error('You started this conversation'))
    await expect(store.release(sessionId)).rejects.toThrow('You started this conversation')
    expect(store.isLive(sessionId), 'a refused hand-back took the conversation away').toBe(true)
  })

  describe('F062 · a window that takes a running conversation back reads what the host knew', () => {
    const bash = { said: 'an-activity', phase: 'tool', detail: 'Bash' } as const
    const quiet = { said: 'nothing', because: 'no-activity-right-now' } as const

    /** A claim answered the way the host answers one, with what it knew beside the page. */
    function claimedWith(
      bridge: ReturnType<typeof fakeBridge>,
      asHandedOver: ResumedSession['asHandedOver'],
    ) {
      const original = bridge.claim
      bridge.claim = async (input) => ({
        ...(await original(input)),
        ...(asHandedOver === undefined ? {} : { asHandedOver }),
      })
    }

    it('🔴 the status the host held, and the activity it was told, replace a page that begins too late to hold them', async () => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      // The page: one turn's opening words and nothing after — no `status` row, no tool call.
      bridge.__history.set('sess_long', [{ ordinal: 0, at: 1_000, event: hello('a long turn') }])
      claimedWith(bridge, { status: 'working', told: bash })
      await store.claim('sess_long')
      const record = store.get('sess_long')!
      expect(record.control.status).toBe('working')
      expect(record.control.activity).toEqual({ phase: 'tool', detail: 'Bash' })
    })

    it('⛔ the page’s own activity stays where the host holds none, and the status is still the host’s', async () => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      bridge.__history.set('sess_long', [
        { ordinal: 0, at: 1_000, event: hello('a long turn') },
        { ordinal: 1, at: 2_000, event: { type: 'activity', phase: 'thinking' } },
      ])
      claimedWith(bridge, { status: 'waiting_permission', told: quiet })
      await store.claim('sess_long')
      const record = store.get('sess_long')!
      expect(record.control.status).toBe('waiting_permission')
      expect(record.control.activity).toEqual({ phase: 'thinking' })
    })

    it('⚑ the host’s activity wins over a sub-agent’s call the page mistook for the conversation’s own', async () => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      bridge.__history.set('sess_long', [
        { ordinal: 0, at: 1_000, event: hello('hand it over') },
        { ordinal: 1, at: 2_000, event: { type: 'activity', phase: 'tool', detail: 'Read' } },
      ])
      claimedWith(bridge, {
        status: 'working',
        told: { said: 'an-activity', phase: 'tool', detail: 'Task' },
      })
      await store.claim('sess_long')
      expect(store.get('sess_long')!.control.activity).toEqual({ phase: 'tool', detail: 'Task' })
    })

    it('🔴 …and the control: nothing handed over leaves the fold exactly as the page makes it', async () => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      bridge.__history.set('sess_long', [{ ordinal: 0, at: 1_000, event: hello('a long turn') }])
      claimedWith(bridge, undefined)
      await store.claim('sess_long')
      const record = store.get('sess_long')!
      expect(record.control.status).toBe('idle')
      expect(record.control.activity).toBeNull()
    })

    it('⛔ the same hand-over is taken on a reload (attachOpen) and ignored on a resume, whose page ends where the new life begins', async () => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      bridge.__history.set('sess_reload', [{ ordinal: 0, at: 1_000, event: hello('running') }])
      bridge.__held.add('sess_reload')
      const attach = bridge.attachOpen
      bridge.attachOpen = async () =>
        (await attach()).map((one) => ({ ...one, asHandedOver: { status: 'working', told: bash } }))
      await store.attachOpen()
      expect(store.get('sess_reload')!.control.status).toBe('working')

      bridge.__history.set('sess_resumed', [{ ordinal: 0, at: 1_000, event: hello('a recording') }])
      const resume = bridge.resume
      bridge.resume = async (input) => ({
        ...(await resume(input)),
        asHandedOver: { status: 'working', told: bash },
      })
      await store.resume('sess_resumed')
      expect(store.get('sess_resumed')!.control.status).not.toBe('working')
      expect(store.get('sess_resumed')!.control.activity).toBeNull()
    })
  })

  it('leaves no half-session behind when a reopen fails', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.resume = () => Promise.reject(new Error('no resumable session: sess_gone'))

    const opened = await store.resume('sess_gone')

    expect(opened).toBeNull()
    expect(store.get('sess_gone')).toBeNull()
    // A reopen failure sets `resumeError` while `launchError` remains empty. A shared ref
    // would show the same refusal in both the row and launcher banner; the negative assertion
    // prevents that duplicate display.
    expect(store.resumeError.value).toContain('no resumable session')
    expect(store.launchError.value).toBeNull()
    store.dispose()
  })

  /**
   * # A launch you can walk away from (102)
   *
   * 100 left one door open and named it: a slot wedged in `starting` had no in-app release, so the
   * only way out of a launcher that never settled was to quit the app. These are the store's half —
   * that a Cancel finds the launch it means, that the rejection it causes is not reported as a
   * failure, and that nothing half-open is left behind.
   */
  it('stops a new conversation that is still opening, and reports no failure for it', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__stall()

    const launching = store.create({ provider: 'claude' })
    // Non-vacuity: the fake really is holding a launch open, so `create` below is genuinely
    // unsettled rather than having already failed for some other reason.
    expect(bridge.__stalledCount()).toBe(1)
    expect(store.isLaunching()).toBe(true)

    expect(await store.cancelLaunch()).toBe(true)
    expect(await launching).toBeNull()

    expect(store.isLaunching()).toBe(false)
    // ⚠️ **The point of the whole test.** The cancel reaches the provider by ABORTING it, so the
    // command always rejects — and a red sentence under a button that means "stop" would be the app
    // arguing with the user about something they asked for.
    expect(store.launchError.value).toBeNull()
    expect(store.resumeError.value).toBeNull()
    expect(store.live.value).toHaveLength(0)
    store.dispose()
  })

  it('…and an ordinary launch still opens, so the cancel is not just a broken start', async () => {
    // The pair 102 asks for by name: a test that only proved "cancel refuses" would pass just as
    // well against a store that had stopped being able to start anything at all.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)

    const sessionId = await store.create({ provider: 'claude' })

    expect(sessionId).not.toBeNull()
    expect(store.launchError.value).toBeNull()
    expect(store.live.value).toHaveLength(1)
    // …and a cancel with nothing in flight is a no-op rather than an error: the launch finishing
    // between the press and the call is a race no press can avoid.
    expect(await store.cancelLaunch()).toBe(false)
    expect(store.live.value).toHaveLength(1)
    store.dispose()
  })

  it('keeps a long Codex reopen visibly starting until the host answers', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__stall()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const reopening = store.resume('sess_orchard')
    try {
      expect(bridge.__stalledCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(store.isLaunching('sess_orchard')).toBe(true)
      expect(store.resumeError.value).toBeNull()
      expect(await store.cancelLaunch('sess_orchard')).toBe(true)
      expect(await reopening).toBeNull()
      expect(store.isLaunching('sess_orchard')).toBe(false)
    } finally {
      vi.useRealTimers()
      await store.cancelLaunch('sess_orchard')
      await reopening
      store.dispose()
    }
  })

  it('stops a REOPEN that is still opening, and leaves no half-attached session (102)', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__stall()

    const reopening = store.resume('sess_wedged')
    // An event for the conversation lands mid-launch — the shape 100's review found, where a
    // buffered event creates a record before the host has said anything about it. Cancelling must
    // take that record with it, or the rail is left offering a session nothing is behind.
    bridge.__emit('sess_wedged', 0, hello('are you there'))
    expect(store.get('sess_wedged')).not.toBeNull()

    expect(await store.cancelLaunch('sess_wedged')).toBe(true)
    expect(await reopening).toBeNull()

    expect(store.get('sess_wedged')).toBeNull()
    expect(store.live.value).toHaveLength(0)
    expect(store.resumeError.value).toBeNull()
    store.dispose()
  })

  it('does not report a launch as failed when the cancel found nothing to stop', async () => {
    // ⚠️ **Review finding.** The store marks a key cancelled BEFORE asking, so the rejection the
    // abort causes is not shown as a failure. When the host answers "there was nothing to cancel",
    // that mark has to come off again — otherwise the press swallows the launch's own, real reason
    // for ending, and the launcher just stops spinning with nothing said.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__stall()

    const launching = store.create({ provider: 'claude' })
    const key = 'launch-1' // the first name this store hands out
    // The launch ends on its own — the host's 15s deadline, a bad cwd, anything — a moment before
    // the press lands. The fake answers the cancel with `false`, exactly as the host does.
    const stalled = bridge.__reject(key, new Error("This conversation's agent did not answer."))
    expect(stalled, 'positive: the launch this test is about really was in flight').toBe(true)

    expect(await store.cancelLaunch()).toBe(false)
    expect(await launching).toBeNull()

    expect(store.launchError.value).toContain('did not answer')
    store.dispose()
  })

  it('cancels the launch it was pointed at, and not the other one in flight', async () => {
    // Two launches at once is ordinary: the rail is on screen while the launcher is, and a reopen
    // does not disable the other rows. A cancel keyed by "whatever this window is doing" would
    // stop both, which is why the key is per gesture.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    bridge.__stall()

    const creating = store.create({ provider: 'claude' })
    const reopening = store.resume('sess_other')
    expect(bridge.__stalledCount()).toBe(2)

    expect(await store.cancelLaunch('sess_other')).toBe(true)
    expect(await reopening).toBeNull()

    // The create is untouched: still in flight, still holding its own name.
    expect(bridge.__stalledCount()).toBe(1)
    expect(store.isLaunching()).toBe(true)
    // ⚠️ **And the answer is per GESTURE** (review). One shared flag would say "yes" here for the
    // reopen that has just been cancelled — which is how the launcher came to render a Cancel that
    // looked up a launch it did not have and did nothing at all.
    expect(store.isLaunching('sess_other')).toBe(false)
    expect(await store.cancelLaunch()).toBe(true)
    expect(await creating).toBeNull()
    store.dispose()
  })

  it.each(['live', 'silent', 'ended', 'errored'] as const)(
    'a later early %s packet without detail clears the earlier detail at adoption',
    async (state) => {
      const bridge = fakeBridge()
      const store = createSessionStore(bridge)
      const agent = [{ label: 'model', value: 'a reported model' }]
      bridge.__liveness('sess_1', 'silent', {
        since: 10,
        detail: 'the earlier silence',
        thinking: true,
        agent,
      })
      bridge.__liveness('sess_1', state, { since: 20 })
      const latest = { state, since: 20, agent }
      expect(store.get('sess_1')?.meta).toBeNull()
      expect(store.get('sess_1')?.earlyLiveness).toEqual(latest)
      await store.create({ provider: 'claude' })
      expect(store.get('sess_1')?.meta?.liveness).toEqual(latest)
      expect(store.get('sess_1')?.earlyLiveness).toBeNull()
      store.dispose()
    },
  )

  it('a later early packet keeps its own detail and the earlier agent disclosure', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const agent = [{ label: 'model', value: 'a reported model' }]
    bridge.__liveness('sess_1', 'silent', { detail: 'old detail', agent })
    bridge.__liveness('sess_1', 'errored', { since: 20, detail: 'the current failure' })
    await store.create({ provider: 'claude' })
    expect(store.get('sess_1')?.meta?.liveness).toEqual({
      state: 'errored',
      since: 20,
      detail: 'the current failure',
      agent,
    })
    store.dispose()
  })

  it('routes liveness to the right conversation once both are open', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const first = (await store.create({ provider: 'claude' })) ?? ''
    const second = (await store.create({ provider: 'codex' })) ?? ''

    bridge.__liveness(second, 'errored')

    expect(store.get(first)?.meta?.liveness.state).toBe('live')
    expect(store.get(second)?.meta?.liveness.state).toBe('errored')
    store.dispose()
  })

  it('lets go of the bridge when the window does', async () => {
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    await store.create({ provider: 'claude' })

    store.dispose()

    expect(bridge.__listening()).toBe(false)
  })

  it('shows what the HOST says after a mode switch, not what was asked for (034)', async () => {
    // The gap between the two is the whole point: neither provider can change the mode of a turn
    // already running, so between the click and the next message the session is genuinely still
    // prompting. A store that wrote the requested mode straight into the record would put the one
    // dangerous claim on screen for exactly as long as a turn lasts.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const id = await store.create({ provider: 'codex' })

    await store.setApprovalMode(id!, 'auto')

    expect(bridge.__calls).toContain(`setApprovalMode:${id}:auto`)
    expect(store.get(id!)?.meta?.approvalMode).toBe('ask')
    expect(store.get(id!)?.meta?.pendingApprovalMode).toBe('auto')
    expect(store.get(id!)?.meta?.approvalNote).toMatch(/from your next message/)
    store.dispose()
  })

  it('a refused mode change clears saving, preserves the mode and exposes the error', async () => {
    const bridge = fakeBridge()
    let refuse: (error: Error) => void = () => {}
    bridge.setApprovalMode = () =>
      new Promise((_resolve, reject) => {
        refuse = reject
      })
    const store = createSessionStore(bridge)
    const id = (await store.create({ provider: 'codex' }))!
    const saving = store.setApprovalMode(id, 'auto')
    expect(store.get(id)?.busy).toBe(true)
    expect(store.get(id)?.meta?.approvalMode).toBe('ask')
    refuse(new Error('Mode could not be saved'))
    await saving
    expect(store.get(id)?.busy).toBe(false)
    expect(store.get(id)?.meta?.approvalMode).toBe('ask')
    expect(store.get(id)?.error).toContain('Mode could not be saved')
    store.dispose()
  })

  it.each(['ask', 'auto'] as const)(
    'keeps native %s updates while a choice is awaiting its answer',
    async (nativeMode) => {
      const bridge = fakeBridge()
      let refuse: (error: Error) => void = () => {}
      bridge.setApprovalMode = () =>
        new Promise((_resolve, reject) => {
          refuse = reject
        })
      const store = createSessionStore(bridge)
      const id = (await store.create({ provider: 'codex' }))!
      const saving = store.setApprovalMode(id, 'auto')
      expect(store.get(id)?.meta?.pendingApprovalMode).toBe('auto')
      bridge.__liveness(id, 'live', {
        approval: {
          approvalMode: nativeMode,
          pendingApprovalMode: null,
          approvalNote: nativeMode,
          blanketGrants: [],
        },
      })
      expect(store.get(id)?.meta?.approvalMode).toBe(nativeMode)
      expect(store.get(id)?.meta?.pendingApprovalMode).toBe(nativeMode === 'auto' ? null : 'auto')
      const record = store.get(id)!
      bridge.refreshConfig = async () => ({ ...record.meta!.config, model: 'fictional-new-model' })
      await store.refreshConfig(id)
      expect(record.meta?.config.model).toBe('fictional-new-model')
      refuse(new Error('Mode could not be saved'))
      await saving
      expect(record.meta?.approvalMode).toBe(nativeMode)
      expect(record.meta?.pendingApprovalMode).toBeNull()
      expect(record.meta?.config.model).toBe('fictional-new-model')
      store.dispose()
    },
  )

  it('recomputes the open list as sessions come and go', async () => {
    // The list is a computed over a reactive Map; if Map mutations were not tracked, the sidebar
    // would simply never update — a failure that looks like nothing happening at all.
    const bridge = fakeBridge()
    const store = createSessionStore(bridge)
    const seen = computed(() => store.live.value.length)

    expect(seen.value).toBe(0)
    const first = (await store.create({ provider: 'claude' }))!
    const record = store.get(first)!
    const error = store.launchError
    expect(seen.value).toBe(1)
    expect(store.live.value[0]).toBe(record)
    bridge.__emit(first, 0, { type: 'status', state: 'working' })
    expect(store.get(first)).toBe(record)
    expect(store.live.value[0]).toBe(record)
    expect(record.control.status).toBe('working')
    store.noteLaunchFailure('The approval choice could not be saved.')
    expect(store.launchError).toBe(error)
    expect(error.value).toBe('The approval choice could not be saved.')
    await store.create({ provider: 'codex' })
    expect(seen.value).toBe(2)
    expect(store.get(first)).toBe(record)
    expect(store.launchError).toBe(error)
    expect(error.value).toBeNull()
    store.dispose()
  })
})
