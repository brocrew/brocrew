import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { WorkGivenOut } from '../src/shared/task-contracts'
import { describe, expect, it } from 'vitest'
import { canSend, sendIntentFor } from '../src/renderer/src/components/PromptComposer.vue'
import {
  COMPACT_HEADING,
  COMPACT_HEADING_AFTER_THE_TURN,
  COMPACT_LINE,
  compactHeading,
  compactionFactsOfAListedConversation,
  NOT_DECLARED,
  NOT_NOW,
  NOT_OFFERED,
  THE_COMPACT_COMMAND,
  compactionOffer,
  type CompactionFacts,
} from '../src/renderer/src/lib/compaction-offer'
import { outgoingCard, type OutgoingCardWords } from '../src/renderer/src/lib/outgoing-card'
import { pieceSays } from '../src/renderer/src/lib/relayed-turn'
import { afterAPlacedLaunch } from '../src/renderer/src/lib/placed-launch'
import { SIGN_IN_SUPERSEDED_BLOCK } from '../src/renderer/src/lib/send-refusals'
import { createSessionStore } from '../src/renderer/src/lib/session-store'
import {
  applyEvent,
  createTranscript,
  type ToolItem,
  type TranscriptState,
} from '../src/renderer/src/lib/transcript'
import { workingTogetherView } from '../src/renderer/src/lib/working-together'
import { workGivenOutView } from '../src/renderer/src/lib/work-given-out'
import type {
  CapabilityStatus,
  CreateSessionInput,
  CreatedSession,
  RuntimeBridge,
} from '../src/shared/runtime-ipc'

import type { WhoCalledWhom, WorkEdge } from '../src/shared/who-called-whom'
import { everythingOverTheWire } from './lib/the-wire'
import { CLAUDE_COMPACTION_NOTE, CODEX_COMPACTION_NOTE } from './provider-capability-fixture'
import { emptyStateReads } from './lib/listing-of'

/**
 * Compact now, and what main now carries: the halves a node process can reach.
 *
 *  - §1: "Compact now…" is offered exactly where the composer's plain Send of `/compact` would go,
 *    with that press's intent (`now`, or `queue` behind a turn), and withheld in words elsewhere.
 *  - §2: the sender's card says the piece its receipt names, by its label.
 *  - §3: the Work tab and the work a conversation was given spell each piece by its label alone.
 *  - §5: a start from the StartAsAgent sheet is its own launch: its own key, its own error, its own
 *    Cancel, and the sheet closes only when the conversation opens.
 *
 * The drawn halves are in `compact-now-and-what-main-now-carries.dom.test.ts`.
 */

/* ================================================================ §1 · R60 — the offer */

const AVAILABLE: CapabilityStatus = { state: 'available', note: CLAUDE_COMPACTION_NOTE }

const facts = (over: Partial<CompactionFacts> = {}): CompactionFacts => ({
  state: 'idle',
  closing: false,
  signInSuperseded: false,
  hasQueued: false,
  compactionIsWaiting: false,
  who: 'Ada',
  ...over,
})

describe('§1 · `R60` — "Compact now…" is offered where a plain Send of /compact would go', () => {
  it('⚑ idle: offered NOW, and the sentence names the provider’s road', () => {
    const offer = compactionOffer(AVAILABLE, facts())
    expect(offer).toEqual({
      offered: true,
      intent: 'now',
      why: CLAUDE_COMPACTION_NOTE,
    })
  })

  it('⚑ busy: offered, QUEUED behind the turn — the composer’s plain press — and said before it', () => {
    const offer = compactionOffer(AVAILABLE, facts({ state: 'busy' }))
    expect(offer.offered && offer.intent).toBe('queue')
    // ⚑ The composer's own answer for the plain press from `busy` (⇧ not held).
    expect(sendIntentFor('busy', false)).toBe('queue')
    expect(offer.why).toContain('Ada is working, so it goes when this turn ends.')
    // ⛔ Never `interrupt`: a turn thrown away inside a confirmed compaction is a second,
    // unconfirmed irreversible act.
    for (const state of ['idle', 'busy'] as const) {
      const one = compactionOffer(AVAILABLE, facts({ state }))
      expect(one.offered && one.intent).not.toBe('interrupt')
    }
  })

  it('⚑ Codex: the same offer, in ITS note — the road differs, the press does not', () => {
    const codex = compactionOffer({ state: 'available', note: CODEX_COMPACTION_NOTE }, facts())
    expect(codex.offered).toBe(true)
    expect(codex.why).toBe(CODEX_COMPACTION_NOTE)
    // ⚑ …which is why the press sends the bare word: `/compact <instructions>` is refused on Codex
    // (`R68`), and the bare word is the one spelling both providers take.
    expect(THE_COMPACT_COMMAND).toBe('/compact')
  })

  /**
   * 🔴 **Parity with the composer, over every state it has** — `canSend('/compact', state, blocked)`
   * answers where a typed `/compact` could be sent, and the offer agrees in every cell. ⚑ **D-010**:
   * a message already held is no longer a cell of its own — the host holds any number, so the
   * press queues behind it as a typed `/compact` would.
   */
  // ⚑ **D-017b · four states, not five** — there is no `ended` composer: every conversation takes a
  // message, and one nothing runs is continued by it.
  it('⚑ it agrees with the composer’s own gate, state by state — a held message included', () => {
    const STATES = ['idle', 'busy', 'starting', 'frozen'] as const
    let compared = 0
    for (const state of STATES) {
      for (const closing of [false, true]) {
        for (const signInSuperseded of [false, true]) {
          for (const hasQueued of [false, true]) {
            const one = facts({ state, closing, signInSuperseded, hasQueued })
            // ⚑ The pane's `sendBlocked` precedence, minus the draft's own reason.
            const blocked = closing
              ? 'closing'
              : state !== 'idle' && state !== 'busy'
                ? null
                : signInSuperseded
                  ? SIGN_IN_SUPERSEDED_BLOCK
                  : null
            const composerWould = canSend(THE_COMPACT_COMMAND, state, blocked)
            const offered = compactionOffer(AVAILABLE, one).offered
            expect(offered, JSON.stringify(one)).toBe(composerWould)
            compared += 1
          }
        }
      }
    }
    expect(compared).toBe(STATES.length * 8)
  })

  it('⛔ withheld in WORDS — every state that cannot send says why, never a blank', () => {
    // ⚑ **D-017b** — no `ended` case: there is no ended conversation. And the closing words say no
    // process fact (`05` rule 5): what a person meets is a conversation taking up a change.
    const cases: [Partial<CompactionFacts>, string][] = [
      [{ closing: true }, 'Applying the change.'],
      [{ signInSuperseded: true }, 'Reopen on the current sign-in first.'],
      [{ state: 'starting' }, 'still opening'],
      [{ state: 'frozen' }, 'Answer the request first.'],
      [
        compactionFactsOfAListedConversation({ is: 'disconnected', running: true, who: 'Ada' }),
        'Its server is disconnected.',
      ],
    ]
    for (const [over, words] of cases) {
      const offer = compactionOffer(AVAILABLE, facts(over))
      expect(offer.offered, JSON.stringify(over)).toBe(false)
      expect(offer.offered === false && offer.lead).toBe(NOT_NOW)
      expect(offer.why, JSON.stringify(over)).toContain(words)
      // ⛔ **`718`'s review**: the drawer sits BESIDE the conversation, so nothing it points at is
      // *above* it — the composer's own words said so, and were false here.
      expect(offer.why, JSON.stringify(over)).not.toMatch(/\babove\b(?! the composer)/)
    }
  })

  /**
   * 🔴 **D-010 · a held message does not withhold it** — whoever wrote it. ⛔ Until D-010 the host
   * refused a second held message, so the drawer said *cancel it or wait*; now the compaction waits
   * its turn behind it, as anything sent would.
   */
  it('🔴 a message already waiting: offered, to go after it when the turn ends', () => {
    const behind = compactionOffer(AVAILABLE, facts({ state: 'busy', hasQueued: true }))
    expect(behind.offered).toBe(true)
    expect(behind.offered && behind.intent).toBe('queue')
    // ⚑ THE CONTROL, one fact over: nothing held — the same offer.
    expect(compactionOffer(AVAILABLE, facts({ state: 'busy' }))).toEqual(behind)
  })

  /**
   * 🔴 **`718`'s second review round — the held message IS the person's `/compact`.** ⛔ The foot
   * told a person who had just confirmed a compaction behind the turn to cancel it *"to compact"*.
   */
  it('🔴 a waiting /compact is the answer on its way — not a message to cancel', () => {
    const waiting = compactionOffer(
      AVAILABLE,
      facts({ state: 'busy', hasQueued: true, compactionIsWaiting: true }),
    )
    expect(waiting.offered).toBe(false)
    expect(waiting.why).toContain('Compaction is queued until Ada finishes')
    expect(waiting.why).not.toContain('Cancel it')
  })

  it('⚑ the confirm asks in the words of what the answer will DO — now, or when this turn ends', () => {
    expect(compactHeading('now')).toBe(COMPACT_HEADING)
    expect(compactHeading('queue')).toBe(COMPACT_HEADING_AFTER_THE_TURN)
    expect(COMPACT_HEADING_AFTER_THE_TURN).toContain('when this turn ends')
    expect(COMPACT_HEADING).not.toBe(COMPACT_HEADING_AFTER_THE_TURN)
  })

  it('⛔ the capability first: not declared, absent, unwired — `087`’s lead, the adapter’s words', () => {
    expect(compactionOffer(null, facts())).toEqual({
      offered: false,
      lead: NOT_OFFERED,
      why: NOT_DECLARED,
    })
    const absent = compactionOffer(
      { state: 'absent', reason: 'It cannot.', checkedAgainst: 'the SDK' },
      facts(),
    )
    expect(absent).toEqual({
      offered: false,
      lead: NOT_OFFERED,
      why: 'It cannot. Checked against: the SDK',
    })
    const unwired = compactionOffer({ state: 'unwired', reason: 'Not wired yet.' }, facts())
    expect(unwired.offered === false && unwired.why).toBe('Not wired yet.')
    // ⚑ …and a conversation with nothing behind the view offers nothing, saying so.
    const alone = compactionOffer(AVAILABLE, null)
    expect(alone.offered).toBe(false)
    expect(alone.why).toContain('no conversation to send it to')
  })

  it('⚑ rule 5 — the confirm’s load-bearing clause, by name', () => {
    expect(COMPACT_LINE).toContain("Can't undo.")
    expect(COMPACT_LINE).toContain('original detail is lost')
  })
})

/* ================================================================ §2 · GAP-2 */

const MESSAGE = 'mcp__brobot__message_agent'

const fold = (events: readonly TranscriptEvent[]): TranscriptState => {
  const state = createTranscript()
  for (const event of events) applyEvent(state, event)
  return state
}

const theCall = (over: object): TranscriptState =>
  fold([
    {
      type: 'tool_inventory',
      naming: { prefix: 'mcp__', separator: '__' },
      declared: {
        server: 'brobot',
        tools: ['message_agent'].map((name) => ({ name, description: '', parameters: [] })),
      },
      published: null,
    } as unknown as TranscriptEvent,
    { type: 'tool_call', id: 'c1', name: MESSAGE, summary: '{}' } as TranscriptEvent,
    {
      type: 'message_sent',
      to: 'sess_pm',
      toProfile: 'pm',
      kind: 'follow-up',
      delivery: 'sent',
      onBehalfOfAPerson: false,
      piece: 'work_1',
      ...over,
    } as TranscriptEvent,
    { type: 'tool_result', id: 'c1', summary: 'ok', ok: true } as TranscriptEvent,
  ])

const cardTask = (state: TranscriptState): string | null => {
  const item = state.items.find((one) => one.kind === 'tool') as ToolItem | undefined
  expect(item?.outgoing, 'the call did not land as a card').toBeTruthy()
  return outgoingCard(item!, item!.outgoing as OutgoingCardWords, null, null).piece
}

describe('§2 · `707` GAP-2, D-016 — the sender’s card says the piece its receipt names', () => {
  it('⚑ the receipt’s label → *W1.1*', () => {
    expect(cardTask(theCall({ label: 'W1.1' }))).toBe('W1.1')
  })

  /**
   * ⛔ **D-016 took the project out of a piece's name**, and a ledger written before it still holds
   * receipts carrying `elsewhere`. Replay is a trust boundary: whatever such a row says — a slug,
   * nothing, a wrong type — the card draws the label alone, and *Piece* where there is none.
   */
  it('⛔ a receipt written before D-016, still carrying `elsewhere`, draws the label alone', () => {
    expect(cardTask(theCall({ label: 'W1.1', elsewhere: 'beta' }))).toBe('W1.1')
    expect(cardTask(theCall({ label: 'W1.1', elsewhere: '' }))).toBe('W1.1')
    expect(cardTask(theCall({ label: 'W1.1', elsewhere: 7 }))).toBe('W1.1')
    expect(cardTask(theCall({ elsewhere: 'beta' }))).toBe('Piece')
  })

  it('⚑ the reader both cards share says the label, *Piece* without one, nothing for no piece', () => {
    expect(pieceSays({ label: 'W1.3' })).toBe('W1.3')
    expect(pieceSays({})).toBe('Piece')
    expect(pieceSays(undefined)).toBeNull()
  })
})

/* ================================================================ §3 · GAP-3 / GAP-4 */

const AT = 1_900_000_000_000

const given = (piece: string): WorkGivenOut => ({
  piece,
  label: 'W1.1',
  title: 'the work',
  state: 'working',
  givenToProfile: 'worker',
  holder: 'sess_worker',
  givenAt: AT - 60_000,
})

describe('§3 · `707` GAP-3, D-016 — the Work tab spells each row by its label alone', () => {
  const tab = (rows: readonly WorkGivenOut[]) =>
    workGivenOutView({
      reading: {
        conversation: 'sess_brobot',
        walk: {
          rows,
          walk: 'every-conversation-this-one-gave-work-to',
          ledgers: rows.length,
          rowsUnread: 0,
        },
        answered: true,
        at: AT,
      },
      forConversation: 'sess_brobot',
      identities: null,
      now: AT,
    })?.rows.map((row) => row.heading)

  it('⚑ a row’s heading is its label, *W1.1*, and names no project', () => {
    expect(tab([given('work_1')])).toEqual(['W1.1'])
  })
})

const edge = (piece: string, over: Partial<WorkEdge> = {}): WorkEdge => ({
  piece,
  label: 'W1.1',
  title: 'the work',
  from: 'sess_brobot',
  fromIdentity: 'brobot',
  to: 'sess_pm',
  toIdentity: 'pm',
  state: 'working',
  givenAt: AT - 60_000,
  endedAt: null,
  ...over,
})

describe('§3b · `707` GAP-4, D-016 — the work this conversation was GIVEN, by label alone', () => {
  const band = (taken: readonly WorkEdge[]) => {
    const answer = {
      conversation: 'sess_brobot',
      parent: null,
      children: {
        rows: [],
        walk: 'every-conversation-this-one-spawned',
        ledgers: 0,
        rowsUnread: 0,
      },
      workGivenOut: {
        rows: [],
        walk: 'every-conversation-this-one-gave-work-to',
        ledgers: 0,
        rowsUnread: 0,
      },
      workTakenIn: {
        rows: taken,
        walk: 'every-piece-of-work-this-one-was-given',
        ledgers: taken.length,
        rowsUnread: 0,
      },
      readAt: AT,
    } as unknown as WhoCalledWhom
    return workingTogetherView({
      reading: { conversation: 'sess_brobot', read: answer, answered: true, atWork: null },
      forConversation: 'sess_brobot',
      identities: null,
      now: AT,
    })
  }

  it('⚑ every piece of work this conversation was GIVEN reads by its label', () => {
    const view = band([edge('work_in', { from: 'sess_parent', to: 'sess_brobot' })])
    expect(view?.taken.map((one) => one.piece.reading.heading)).toEqual(['W1.1'])
  })
})

/* ================================================================ §5 · F-9 */

type Pending = { resolve: (created: CreatedSession) => void; reject: (cause: Error) => void }

function aBridge(): { bridge: RuntimeBridge; launches: Map<string, Pending>; cancelled: string[] } {
  const launches = new Map<string, Pending>()
  const cancelled: string[] = []
  const bridge = {
    ...emptyStateReads(),
    onEvent: () => () => {},
    onLiveness: () => () => {},
    attachOpen: () => Promise.resolve({ sessions: [] }),
    createSession: (input: CreateSessionInput & { launchKey: string }) =>
      new Promise<CreatedSession>((resolve, reject) =>
        launches.set(input.launchKey, { resolve, reject }),
      ),
    cancelLaunch: ({ launchKey }: { launchKey: string }) => {
      cancelled.push(launchKey)
      launches.get(launchKey)?.reject(new Error('cancelled'))
      return Promise.resolve(true)
    },
  } as unknown as RuntimeBridge
  // ⚑ **Over the wire** (`361` §2): the store is handed what `ipcRenderer.invoke` would hand it.
  return { bridge: everythingOverTheWire(bridge), launches, cancelled }
}

const INPUT: CreateSessionInput = { provider: 'claude', profileId: 'pm', approvalMode: 'ask' }

describe('§5 · `710` F-9 — the sheet’s launch is its own: key, error and Cancel', () => {
  it('🔴 a refused start from the SHEET lands in `placedError`, and the launcher shows nothing', async () => {
    const { bridge, launches } = aBridge()
    const store = createSessionStore(bridge)
    const started = store.create(INPUT, 'sheet')
    expect(store.isPlacing()).toBe(true)
    // ⛔ The launcher is NOT put into `starting` by a press it did not make.
    expect(store.isLaunching()).toBe(false)
    const [key] = [...launches.keys()]
    launches.get(key!)!.reject(new Error('Claude is not signed in on this machine.'))
    expect(await started).toBeNull()
    expect(store.placedError.value).toBe('Claude is not signed in on this machine.')
    expect(store.launchError.value).toBeNull()
    expect(store.isPlacing()).toBe(false)
  })

  it('⚑ THE CONTROL — the front door’s refusal is the launcher’s, as it always was', async () => {
    const { bridge, launches } = aBridge()
    const store = createSessionStore(bridge)
    const started = store.create(INPUT)
    expect(store.isLaunching()).toBe(true)
    launches.get([...launches.keys()][0]!)!.reject(new Error('refused'))
    expect(await started).toBeNull()
    expect(store.launchError.value).toBe('refused')
  })

  it('🔴 …and the front door’s launch is not the sheet’s: neither its flag nor its refusal', async () => {
    const { bridge, launches } = aBridge()
    const store = createSessionStore(bridge)
    const started = store.create(INPUT)
    expect(store.isPlacing()).toBe(false)
    launches.get([...launches.keys()][0]!)!.reject(new Error('refused'))
    await started
    expect(store.placedError.value).toBeNull()
  })

  it('⛔ a second try clears the sheet’s last refusal the moment it is asked — never beside its own spinner', async () => {
    const { bridge, launches } = aBridge()
    const store = createSessionStore(bridge)
    const first = store.create(INPUT, 'sheet')
    launches.get([...launches.keys()][0]!)!.reject(new Error('refused once'))
    await first
    expect(store.placedError.value).toBe('refused once')
    void store.create(INPUT, 'sheet')
    expect(store.isPlacing()).toBe(true)
    expect(store.placedError.value).toBeNull()
  })

  /**
   * 🔴 **`718`'s review — two sheet launches at once** (a sheet closed while its start ran, and
   * another started): the first one's refusal is ITS OWN, handed to its own caller, and never drawn
   * beside the second one's spinner.
   */
  it('🔴 a superseded sheet launch’s refusal goes to its own caller — never into the current launch’s ref', async () => {
    const { bridge, launches } = aBridge()
    const store = createSessionStore(bridge)
    const heardByA: string[] = []
    const heardByB: string[] = []
    const a = store.create(INPUT, 'sheet', (said) => heardByA.push(said))
    void store.create(INPUT, 'sheet', (said) => heardByB.push(said))
    const [aKey] = [...launches.keys()]
    launches.get(aKey!)!.reject(new Error('A was refused'))
    expect(await a).toBeNull()
    expect(heardByA).toEqual(['A was refused'])
    // ⛔ B is still starting, and its surface is handed nothing of A's.
    expect(store.isPlacing()).toBe(true)
    expect(store.placedError.value).toBeNull()
    expect(heardByB).toEqual([])
  })

  it('⚑ THE CONTROL — the CURRENT launch’s refusal lands in the ref and in its caller alike', async () => {
    const { bridge, launches } = aBridge()
    const store = createSessionStore(bridge)
    const heard: string[] = []
    const one = store.create(INPUT, 'sheet', (said) => heard.push(said))
    launches.get([...launches.keys()][0]!)!.reject(new Error('refused'))
    await one
    expect(store.placedError.value).toBe('refused')
    expect(heard).toEqual(['refused'])
  })

  it('🔴 the sheet’s Cancel stops the SHEET’s launch — and says nothing, as a Cancel should', async () => {
    const { bridge, cancelled, launches } = aBridge()
    const store = createSessionStore(bridge)
    const front = store.create(INPUT)
    const sheet = store.create(INPUT, 'sheet')
    const [frontKey, sheetKey] = [...launches.keys()]
    expect(await store.cancelPlaced()).toBe(true)
    // ⛔ **Asserted BEFORE awaiting the sheet** (`718`'s review): were the front door's launch the one
    // cancelled, the sheet's promise would never settle and the defect would read as a timeout.
    expect(cancelled).toEqual([sheetKey])
    expect(cancelled).not.toContain(frontKey)
    expect(store.isLaunching()).toBe(true)
    expect(await sheet).toBeNull()
    expect(store.placedError.value).toBeNull()
    expect(store.isPlacing()).toBe(false)
    void front
  })

  /**
   * The two moments a sheet launch settles in, as data (`placed-launch.ts`): `RuntimeScreen` is
   * mounted by no test, so the decision it makes is made here.
   */
  it('🔴 opened: close the sheet that asked — and only if it is still the one up', () => {
    expect(afterAPlacedLaunch({ kind: 'opened' }, true)).toEqual({ close: true, notice: null })
    // ⛔ Another overlay is up now — a fresh sheet mid-typing — and it is not this launch's to close.
    expect(afterAPlacedLaunch({ kind: 'opened' }, false)).toEqual({ close: false, notice: null })
  })

  it('🔴 refused: the sheet that asked draws it; a sheet that is gone has it SAID, once', () => {
    expect(afterAPlacedLaunch({ kind: 'refused', sentence: 'no' }, true)).toEqual({
      close: false,
      notice: null,
    })
    expect(afterAPlacedLaunch({ kind: 'refused', sentence: 'no' }, false)).toEqual({
      close: false,
      notice: 'no',
    })
  })
})
