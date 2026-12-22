import { hostsOverAScratchDatabase } from './lib/hosts-over-a-scratch-database'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { parseSessionRef, type AgentRuntime, type RuntimeEvent } from '@brobot2/runtime'
import { FakeRuntime } from '@brobot2/runtime/testing'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { type SessionStore } from '../src/main/db/session-store'
import { NULL_SESSION_STORE } from './lib/null-session-store'
import type {
  RuntimeEventSink,
  RuntimeHost,
  TestHostDeps as RuntimeHostDeps,
} from './helpers/test-host'
import { sinkOwnerId } from '../src/main/runtime/window-caller'
import { RecordingSink, typedTurn, waitFor } from './helpers/session-persistence-fixture'

// A real host and temporary database prove which rows survive the process that wrote them.

describe('session persistence', () => {
  let dir: string
  let db: AppDatabase
  let store: SessionStore
  let host: RuntimeHost
  let sink: RecordingSink
  let calls: string[]

  const scratch = hostsOverAScratchDatabase('brobot2-persist-')
  const buildHost = (overrides: Partial<RuntimeHostDeps> = {}) => scratch.host(overrides)

  const sessionRows = () =>
    db
      .prepare<[], Record<string, unknown>>('SELECT * FROM provider_session ORDER BY created_at')
      .all()
  const eventRows = (sessionId: string) =>
    db
      .prepare('SELECT * FROM events WHERE session_id = ? ORDER BY ordinal')
      .all(sessionId) as Record<string, unknown>[]

  beforeEach(() => {
    dir = scratch.dir
    db = scratch.db
    store = scratch.store
    calls = []
    host = buildHost()
    sink = new RecordingSink(sinkOwnerId({ id: 1 }), calls)
  })

  it('records the session the moment it is created', async () => {
    const created = await host.createSession({ provider: 'claude', cwd: dir }, sink)

    const rows = sessionRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      id: created.sessionId,
      provider: 'claude',
      cwd: dir,
      approval_mode: 'ask',
    })
    // The count the start screen reads is no longer permanently zero.
    expect(db.prepare('SELECT count(*) AS c FROM provider_session').get()).toEqual({ c: 1 })
  })

  it('persists the approval mode, because it is the one thing resume cannot re-derive', async () => {
    await host.createSession({ provider: 'claude', approvalMode: 'auto' }, sink)
    await host.createSession({ provider: 'codex', approvalMode: 'ask' }, sink)

    expect(sessionRows().map((row) => row.approval_mode)).toEqual(['auto', 'ask'])
  })

  it('writes the provider ref once the session announces it, and it round-trips', async () => {
    const created = await host.createSession({ provider: 'codex' }, sink)
    await waitFor(() => sessionRows()[0]?.external_ref !== null, 'the ref to be recorded')

    const stored = sessionRows()[0]?.external_ref as string
    // Round-trippable, not just a string that happened to be saved.
    expect(parseSessionRef(stored)).toMatchObject({ provider: 'codex', cwd: created.cwd })
    expect(parseSessionRef(stored).sessionId).toBe(created.ref?.sessionId)
  })

  it('follows the session status as it changes', async () => {
    const created = await host.createSession({ provider: 'claude' }, sink)
    await host.send(created.sessionId, 'hello', sink)
    await waitFor(
      () => sessionRows()[0]?.status === 'waiting_permission',
      'the status to follow the session',
    )

    await host.respondPermission(created.sessionId, 'turn_1_perm', { outcome: 'allow' }, sink)
    await waitFor(() => sessionRows()[0]?.status === 'idle', 'the turn to settle')

    await host.close(created.sessionId, sink)
    expect(sessionRows()[0]?.status).toBe('ended')
  })

  it('replays a question recorded BEFORE the option shape changed (143)', async () => {
    // ⛔ **The hole a shape change opens, and nothing in the type system was going to find it.**
    // 143 turned `options: string[]` into `UserInputOption[]`. Replay does not parse — it CASTS
    // (`toPersistedEvents`: `JSON.parse(row.payload) as TranscriptEvent`) — and `historyWindow` hands
    // `entry.event` to the renderer untouched, while `toWireEvent`, which DOES re-parse and would
    // have coerced it, sits on the live emit path only. So a row written before this dispatch would
    // have reached `UserInputCard.vue` as strings behind a type promising objects, and every chip
    // would have rendered `option.label` as `undefined`: blank buttons, no error, no failing test.
    //
    // ⚠️ **Five such rows exist in the live database this was measured against** — 145 re-counted
    // them exactly: three with one question and four options, two with two questions and seven, all
    // 26 options bare strings. One of the two-question rows is the call 139 was raised for. The row
    // below is that shape verbatim.
    const created = await host.createSession({ provider: 'claude' }, sink)
    const legacy = {
      type: 'user_input_request',
      id: 'toolu_legacy',
      prompt: 'AskUserQuestion',
      questions: [
        {
          id: 'q0',
          prompt: 'Which capability groups should the showcase cover?',
          options: ['Core rendering + tools (Recommended)', 'Interactive UI elements'],
        },
      ],
    }
    // Written straight to the ledger, because that is what a pre-143 row IS: no adapter alive today
    // can produce one, so going through one would test the migration against the new shape.
    db.prepare(
      'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)' +
        ' VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      'ev_legacy',
      created.sessionId,
      0,
      9_000,
      'user_input_request',
      JSON.stringify(legacy),
      Date.now(),
    )

    const replayed = store
      .events(created.sessionId)
      .find((entry) => entry.event.type === 'user_input_request')
    expect(replayed, 'the legacy row came back out of the ledger').toBeDefined()
    const questions = (replayed!.event as { questions: { options: unknown[] }[] }).questions
    expect(questions[0]!.options).toEqual([
      { label: 'Core rendering + tools (Recommended)' },
      { label: 'Interactive UI elements' },
    ])

    // ⛔ **And NOTHING is invented on the way through** (086). A row that never carried a
    // description, a header or an escape flag must not gain one — an empty description would make
    // "the model gave no reason" and "the model gave the empty reason" the same thing on screen.
    expect(questions[0]).toEqual({
      id: 'q0',
      prompt: 'Which capability groups should the showcase cover?',
      options: [
        { label: 'Core rendering + tools (Recommended)' },
        { label: 'Interactive UI elements' },
      ],
    })
  })

  it('drops a stored question it cannot PARSE, rather than half-rendering it (146 §4.1)', async () => {
    // ⛔ **145 MEDIUM 1: 143 closed the cast with a hand-written coercion, and the coercion trusted
    // everything it had not been told about.** It looked for bare strings and cast the rest, so the
    // schema and the replay path were two validators kept in step by hand — the class of hole 143
    // §0 named, re-opened one function down. Each malformed shape produced a DIFFERENT accident:
    //
    //  - `["A", 42]` → a chip whose label is a number, rendered as `undefined`.
    //  - `[{label: 42}]` → survives to `label.trim()` and THROWS, in the renderer.
    //  - a `questions` field that is not an array → throws inside the migration itself.
    //
    // ⚑ **The route taken: replay PARSES, with the same schema every other path uses.** There is
    // one definition of an option now, so there is nothing left to keep in step. A row that does
    // not parse reaches `toPersistedEvents`'s own long-standing policy — *"a row we cannot parse is
    // skipped rather than replayed as something else: a transcript with a hole is honest, a
    // transcript with a fabricated entry is not"* — and all three land there together.
    const created = await host.createSession({ provider: 'claude' }, sink)
    const insert = db.prepare(
      'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)' +
        ' VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    const malformed = [
      ['ev_num', { id: 'q0', prompt: 'a', options: ['A', 42] }],
      ['ev_lbl', { id: 'q0', prompt: 'a', options: [{ label: 42 }] }],
      ['ev_box', { id: 'q0', prompt: 'a', options: 'not a list' }],
    ] as const
    malformed.forEach(([id, question], i) => {
      insert.run(
        id,
        created.sessionId,
        0,
        9_100 + i,
        'user_input_request',
        JSON.stringify({
          type: 'user_input_request',
          id: `toolu_${id}`,
          prompt: 'AskUserQuestion',
          questions: [question],
        }),
        Date.now(),
      )
    })
    // …and one GOOD row after them, which is what makes the assertion below non-vacuous: replay has
    // to keep going, not stop at the first row it cannot read.
    insert.run(
      'ev_good',
      created.sessionId,
      0,
      9_200,
      'user_input_request',
      JSON.stringify({
        type: 'user_input_request',
        id: 'toolu_good',
        prompt: 'AskUserQuestion',
        questions: [{ id: 'q0', prompt: 'a', options: ['A'] }],
      }),
      Date.now(),
    )

    const cards = store
      .events(created.sessionId)
      .filter((entry) => entry.event.type === 'user_input_request')

    expect(cards.map((entry) => (entry.event as { id: string }).id)).toEqual(['toolu_good'])
    expect(
      (cards[0]!.event as { questions: { options: unknown[] }[] }).questions[0]!.options,
    ).toEqual([{ label: 'A' }])
  })

  it('a skipped row says so where WE can see it, even though the reader is not told (150)', async () => {
    // ⛔ **150's ruling on 148 M4, pinned so it is a decision rather than an omission.** A skip is
    // invisible to the reader at the EDGES of a window: an interior one leaves an ordinal gap that
    // the gap check already reports, but a leading, trailing or only row vanishes exactly like a row
    // that never existed. The user-facing mark is BACKLOGGED — it needs a wire field, a surface and
    // wording honest about a cause we cannot state, for a condition with no observed instance in
    // this app's history — and that is only a safe call because the skip is no longer silent to us.
    //
    // ⚑ Without this test the warn is a line nobody would notice losing, and the backlogged item
    // would go back to being undiagnosable the first time it fires.
    const warnings: string[] = []
    const warn = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(' '))
    try {
      const created = await host.createSession({ provider: 'claude' }, sink)
      db.prepare(
        'INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)' +
          ' VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).run('ev_bad', created.sessionId, 0, 9_300, 'assistant_message', '{not json', Date.now())

      const events = store.events(created.sessionId)
      expect(
        events.some((entry) => entry.ordinal === 9_300),
        'the row really was skipped',
      ).toBe(false)
      expect(warnings.join('\n')).toContain('9300')
      expect(warnings.join('\n')).toContain('skipped')
    } finally {
      console.warn = warn
    }
  })

  it('keeps a gap-free ledger in emit order', async () => {
    const created = await host.createSession({ provider: 'claude' }, sink)
    await host.send(created.sessionId, 'hello', sink)
    await waitFor(
      () => sink.messages.some((m) => m.event.type === 'permission_request'),
      'the permission card',
    )
    await host.respondPermission(created.sessionId, 'turn_1_perm', { outcome: 'allow' }, sink)
    await waitFor(() => sink.messages.some((m) => m.event.type === 'turn'), 'the terminal turn')
    await host.close(created.sessionId, sink)

    const rows = eventRows(created.sessionId)
    expect(rows.length).toBeGreaterThan(5)
    // Monotonic from zero with no holes…
    expect(rows.map((row) => row.ordinal)).toEqual(rows.map((_row, index) => index))
    // …and the same events, in the same order, that the renderer was shown.
    expect(rows.map((row) => row.type)).toEqual(sink.messages.map((m) => m.event.type))
  })

  it('records what we sent, not only what came back', async () => {
    // The §7 smoke found this: a session reopened with the agent's replies and none of
    // the questions, because no provider reports our own turns — Codex echoes them as
    // unrecognized chatter and Claude not at all. Half a conversation is not a transcript.
    const created = await host.createSession({ provider: 'claude' }, sink)
    await host.send(created.sessionId, 'write the file', sink)

    const ours = eventRows(created.sessionId).filter((row) => row.type === 'user_turn')
    expect(ours).toHaveLength(1)
    // ⚑ **F093 · R2** — the row also keeps the whole text the provider was handed.
    const { sent, ...row } = JSON.parse(String(ours[0]?.payload)) as { sent?: string }
    expect(row).toEqual(typedTurn('write the file'))
    expect(sent).toContain('write the file')
  })

  it('does not record a turn the runtime refused', async () => {
    // An append-only ledger cannot take a row back, so the turn is recorded only after
    // the send is accepted. A refused one leaves no trace and no hole in the ordinals.
    const refusing = buildHost({
      createRuntime: (provider) => {
        const runtime = new FakeRuntime(provider)
        const refuser: AgentRuntime = {
          provider,
          resume: (ref, options) => runtime.resume(ref, options),
          listModels: (context) => runtime.listModels(context),
          start: async (options) => {
            const handle = await runtime.start(options)
            // Everything else stays real; only the send fails, the way a dead provider does.
            return Object.assign(Object.create(handle) as typeof handle, {
              send: () => Promise.reject(new Error('provider is gone')),
            })
          },
        }
        return refuser
      },
    })
    const created = await refusing.createSession({ provider: 'claude' }, sink)
    await expect(refusing.send(created.sessionId, 'never mind', sink)).rejects.toThrow(
      'provider is gone',
    )

    const rows = eventRows(created.sessionId)
    expect(rows.some((row) => row.type === 'user_turn')).toBe(false)
    expect(rows.map((row) => row.ordinal)).toEqual(rows.map((_row, index) => index))
    await refusing.closeAll()
  })

  it('stores each event as its validated payload, replayable as a RuntimeEvent', async () => {
    const created = await host.createSession({ provider: 'claude' }, sink)
    // ⚑ **D-017 · R4** — the host's own `launched` row takes ordinal 0 now, so the provider's
    // opening `session` event is the SECOND row; this test is about the provider's event.
    await waitFor(() => eventRows(created.sessionId).length >= 3, 'the opening events')

    const rows = eventRows(created.sessionId)
    expect(rows[0]?.type).toBe('launched')
    const first = rows[1]
    const payload = JSON.parse(String(first?.payload)) as RuntimeEvent
    expect(payload.type).toBe('session')
    expect(first?.type).toBe(payload.type)
  })

  it('writes before it publishes — a crash in between still leaves the event durable', async () => {
    // The interleaving is the assertion: every event is in the ledger before the
    // renderer hears about it, so anything the UI showed is already recoverable.
    const ordering: string[] = []
    const watched = buildHost({
      store: {
        ...store,
        create: (record) => {
          ordering.push('create')
          store.create(record)
        },
        append: (sessionId, ordinal, event, at) => {
          ordering.push(`persist:${ordinal}`)
          store.append(sessionId, ordinal, event, at)
        },
      },
    })
    const watchingSink = new RecordingSink(sinkOwnerId({ id: 1 }), ordering)

    const created = await watched.createSession({ provider: 'claude' }, watchingSink)
    await waitFor(() => watchingSink.messages.length >= 2, 'the opening events')
    await watched.closeAll()

    expect(ordering[0]).toBe('create')
    const pairs = ordering.slice(1)
    for (let i = 0; i + 1 < pairs.length; i += 2) {
      expect(pairs[i]).toBe(`persist:${i / 2}`)
      expect(pairs[i + 1]).toBe(`publish:${i / 2}`)
    }
    expect(eventRows(created.sessionId).length).toBeGreaterThan(0)
  })

  it('keeps recording when nobody is listening — a closed window must not hole the ledger', async () => {
    // The renderer is what stops; the session is what continues. If the ledger only
    // grew while a window was open, resume would replay a transcript with gaps.
    const deaf: RuntimeEventSink = {
      ownerId: 'owner:gone',
      aPersonIsBehindIt: true,
      alive: false,
      send: () => {},
      sendLiveness: () => {},
    }
    const created = await host.createSession({ provider: 'claude' }, deaf)
    // ⚠️ `deaf`, not the suite's live sink (203): the window is GONE, not replaced — its owner id is
    // still the owner of this session, and a send from anyone else is exactly what 195 H1 refuses.
    await host.send(created.sessionId, 'hello', deaf)
    await waitFor(() => eventRows(created.sessionId).length >= 5, 'events to be recorded anyway')

    const rows = eventRows(created.sessionId)
    expect(rows.map((row) => row.ordinal)).toEqual(rows.map((_row, index) => index))
  })

  it('offers exactly the sessions a resume could use', async () => {
    const claude = await host.createSession({ provider: 'claude', approvalMode: 'auto' }, sink)
    await waitFor(() => sessionRows()[0]?.external_ref !== null, 'the ref')
    await host.close(claude.sessionId, sink)

    const resumable = host.resumableSessions()
    expect(resumable).toHaveLength(1)
    expect(resumable[0]).toMatchObject({
      sessionId: claude.sessionId,
      provider: 'claude',
      approvalMode: 'auto',
      status: 'ended',
    })
    // The ref is parsed, not raw text — 084 gets something it can resume from directly.
    expect(resumable[0]?.ref.sessionId).toBe(claude.ref?.sessionId)
  })

  it('a mid-conversation mode change is RECORDED, so a resume carries on with it (034)', async () => {
    // The column already governed resume — it was simply written once, at creation, because that
    // was the only moment the mode could be chosen. Without this write, a session resumed after the
    // user turned yolo on would quietly start prompting again; one resumed after they turned it
    // OFF would quietly not, which is the direction that matters.
    const created = await host.createSession({ provider: 'codex', approvalMode: 'ask' }, sink)
    await waitFor(() => sessionRows()[0]?.external_ref !== null, 'the ref')

    await host.setApprovalMode(created.sessionId, 'auto', sink)
    expect(store.find(created.sessionId)?.approvalMode).toBe('auto')

    // And back — the record follows the user, not the creation-time choice.
    await host.setApprovalMode(created.sessionId, 'ask', sink)
    expect(store.find(created.sessionId)?.approvalMode).toBe('ask')
    await host.close(created.sessionId, sink)
  })

  it('will not offer a session that has no ref to resume from', () => {
    store.create({
      id: 'sess_refless',
      provider: 'claude',
      cwd: dir,
      approvalMode: 'ask',
      profileId: 'default',
    })
    expect(host.resumableSessions()).toEqual([])
    // …but it is not simply dropped: a session that vanishes from the list is the very
    // silence this feature exists to end, so it comes back with the reason instead.
    expect(host.unresumableSessions()).toEqual([
      {
        sessionId: 'sess_refless',
        provider: 'claude',
        connectionId: null,
        cwd: dir,
        status: 'idle',
        // 🔴 **421 · `idle` and NOT running, in one row, which is why the column cannot answer
        // this question.** `store.create` wrote a row this host has no slot for — the same shape a
        // crash leaves behind, and the shape `settleOrphanRuns` settles a stranded run INTO. A rail
        // that derived *"the app is running it"* from a non-terminal status would offer a take-over
        // on this row, and the host would refuse it `not-running`.
        running: 'not-running',
        // ⚑ **D-017b · what it is doing, in the one derivation** (`agent-state.ts`) — idle, never a
        // word about a process or about a quit (`05` rule 5): the `closing` and *did not finish
        // quitting* facts went with the rows that drew them.
        state: { is: 'idle' },
        providerBlockStatus: 'current',
        providerBlock: null,
        providerBlockLastKnown: null,
        // ⚑ **D-016 · R2 — named by its ROOT, and untitled**: no conversation started this one, so
        // `store.create` wrote the root a person gave it in the same transaction — the first root,
        // and its title is `null` until its owner names it.
        named: { label: 'W1', title: null, definitionOfDone: null },
        // A known zero, not an unavailable count: the row is stored and started no conversation.
        // No status line was set on its root, so `namingTaskStatus` stays absent.
        startedHereCount: 0,
        // 1259 · its address and title, as its header reads them: named by its profile for now.
        called: {
          conversation: 'sess_refless',
          address: 'W1',
          title: expect.any(String),
          author: null,
          profileFallback: true,
        },
        profileId: 'default',
        // We ran this one ourselves, so it is not adopted from anywhere.
        adoptedAt: null,
        updatedAt: expect.any(Number),
        // ⚑ **A row the rail can now tell apart from a readable one** (151). It is on this shape
        // because a conversation that cannot be reopened is offered READ instead (118), and one we
        // hold nothing of can be offered neither — which is a row that must not look pressable.
        hasTranscript: false,
        // ⚑ **222 — null, and it is the honest value.** This session never took a turn, so there is
        // no closed turn to have an ending. A row like this is the one place `null` is not "we did
        // not look": there is nothing there to have ended, and the surface renders nothing.
        lastEnding: null,
        // ⛔ **The rail's discriminator, and this row is on the side that STAYS** (154). A
        // conversation this app ran is one you can pick up again — or, here, one you cannot, for a
        // reason that has nothing to do with whose folder it came out of. `toEqual` rather than
        // `toMatchObject` is what makes the field's absence a failure rather than a silence.
        foundInUserHome: false,
        // ⛔ **The second provenance, and this row is on the side that stays too** (214 §1). A
        // restored bundle is unresumable for a different reason and with a different sentence —
        // `toEqual` is what makes the difference between the two an assertion rather than a hope.
        restoredFromBundle: false,
        // ⛔ **151 · the mechanism dropped, the claim kept.** *"the provider never gave it an id"*
        // named a handshake the reader has no reason to know; the clause in front of it was already
        // the fact. Nothing new is asserted — a row with no ref is one no turn was recorded for.
        // ⚑ **D-017b** — *carry on from*, not *reopen*: a message is what continues a conversation.
        reason: 'no turn was ever taken in this one, so there is nothing to carry on from',
      },
    ])
  })

  /**
   * **The ref is on disk before anyone is told it exists** (163 §2, the PM's ruling).
   *
   * *"If the UI can render it, the app has it."* The window and the row are written from the same
   * `deliver` call — the ledger row first, the message after — so there is no "next convenient
   * write" to move this to; what this pins is that it stays that way. A ref that reached the screen
   * and not the database is a conversation the provider is holding on disk under a name only the
   * screen ever knew, and `toResumable` drops the row for good.
   */
  it('⛔ has the ref ON DISK before the renderer is told it (163)', async () => {
    // A second connection, opened before anything is written and never handed to the app. What it
    // can see is what a NEXT LAUNCH sees: committed rows, no finalizer, no drain — the state a
    // SIGKILL leaves. `smoke:ui` step 44 is the live half of this.
    const onDisk = scratch.alsoClose(openDatabase(join(dir, 'brobot2.sqlite')))
    const refOnDisk = (sessionId: string): string | null =>
      (
        onDisk.prepare('SELECT external_ref FROM provider_session WHERE id = ?').get(sessionId) as
          { external_ref: string | null } | undefined
      )?.external_ref ?? null

    let refWhenTold: string | null | undefined
    const watching: RuntimeEventSink = {
      ownerId: sinkOwnerId({ id: 1 }),
      aPersonIsBehindIt: true,
      alive: true,
      send: (message) => {
        // The FIRST announcement only: what the database held at the instant the renderer could
        // first have drawn a thread id.
        if (message.event.type === 'session' && refWhenTold === undefined) {
          refWhenTold = refOnDisk(message.sessionId)
        }
      },
      sendLiveness: () => {},
    }

    try {
      const created = await host.createSession({ provider: 'codex', cwd: dir }, watching)
      await waitFor(() => refWhenTold !== undefined, 'the session event')

      expect(refWhenTold, 'the renderer was told a ref the database did not have').not.toBeNull()
      expect(parseSessionRef(refWhenTold as string).sessionId).toEqual(expect.any(String))
      // …and it is the row's own ref, not some other session's: the reopen list reads this one.
      expect(refOnDisk(created.sessionId)).toBe(refWhenTold)
      await host.close(created.sessionId, sink)
    } finally {
      onDisk.close()
    }
  })

  /**
   * The pair the ruling above needs, and the sentence that was wrong (163 §2).
   *
   * A row with no ref is not always a row nothing happened in — and until this, the app said it was.
   */
  it('⛔ tells a session that never started from one that stopped before it was named (163)', () => {
    const refless = (id: string): void => {
      store.create({
        id,
        provider: 'claude',
        cwd: dir,
        approvalMode: 'ask',
        profileId: 'default',
      })
    }
    // Nothing at all: created, never sent to. The old sentence is TRUE of this one and stays.
    refless('sess_untouched')
    // A turn was taken and the process went before the handshake came back — the shape a SIGKILL
    // mid-first-turn leaves, and the one `smoke:ui` 44 kills the app to produce.
    refless('sess_killed_early')
    store.append('sess_killed_early', 0, { type: 'user_turn', text: 'count to forty' }, 1_000)
    store.append('sess_killed_early', 1, { type: 'status', state: 'working' }, 1_001)

    const reasons = new Map(
      host.unresumableSessions().map((row) => [row.sessionId, row.reason] as const),
    )
    expect(reasons.get('sess_untouched')).toBe(
      'no turn was ever taken in this one, so there is nothing to carry on from',
    )
    // ⛔ **The defect 163 came for.** Said about the row below, "no turn was ever taken in this one"
    // is contradicted by that row's own turn table — 086: never claim something else instead.
    expect(reasons.get('sess_killed_early')).toBe(
      'this one stopped before Claude gave it an id, so there is nothing to carry on from',
    )
    // Non-vacuity: the row really did record a turn, so the sentence above is about a session that
    // took one rather than about a fixture that differs from its neighbour by nothing.
    expect(store.turns('sess_killed_early')).toHaveLength(1)
    expect(store.turns('sess_untouched')).toEqual([])
  })

  it('⛔ says which rows the sweep found in the user’s OWN folder, off the row (154)', () => {
    /**
     * The adopted row in the shape handed over by the store.
     *
     * As seen on a real machine: `profile_id` NULL with an `adopted_at` — one of the person's own
     * Claude conversations, swept out of `~/.claude` by `046`/`047`. The rail reads this field and
     * drops the row; the Sessions page reads the same field for its Origin facet. ⚠️ **Both from
     * one call to `foundInUserHome`**, which is what `032` asks and what `session-library.ts`'s own
     * copy of the predicate was not.
     */
    store.create({
      id: 'sess_adopted',
      provider: 'claude',
      cwd: dir,
      approvalMode: 'ask',
      profileId: 'default',
    })
    // ⚠️ **Both columns written here, and `create` cannot do it.** `profileId` is a `string` on
    // that API — an app-owned row always has one — so the state this test is about is reachable
    // only the way the sweep reaches it: `046` writes the row with a NULL profile and a timestamp.
    db.prepare('UPDATE provider_session SET adopted_at = ?, profile_id = NULL WHERE id = ?').run(
      1_000,
      'sess_adopted',
    )
    store.create({
      id: 'sess_ours',
      provider: 'claude',
      cwd: dir,
      approvalMode: 'ask',
      profileId: 'default',
    })
    /**
     * A conversation adopted from a home provisioned by this app is both adopted and
     * app-owned; `adopt-sessions.test.ts` measured 13 rows of that shape and none from
     * personal homes. It stays on the rail, so `adopted_at !== null` alone cannot be the
     * exclusion predicate.
     */
    store.create({
      id: 'sess_ours_adopted',
      provider: 'claude',
      cwd: dir,
      approvalMode: 'ask',
      profileId: 'reviewer',
    })
    db.prepare('UPDATE provider_session SET adopted_at = ? WHERE id = ?').run(
      2_000,
      'sess_ours_adopted',
    )
    /**
     * ⛔ **The fourth row, and the mutation table is what found it.** `adopted_at` alone is not the
     * rule (above) and neither is a NULL `profile_id` — because migration `0003` adds that column
     * with **no default and no backfill**:
     *
     * ```sql
     * ALTER TABLE `provider_session` ADD `profile_id` text;
     * ```
     *
     * ⚠️ So every conversation this app ran before profiles existed has a NULL profile and no
     * `adopted_at`. Read on the profile alone, all of them become *"found in your own folder"* —
     * and a conversation the user CAN reopen vanishes from the list whose purpose is reopening.
     * That is the same silence `046` exists to end, arriving from the other direction.
     */
    store.create({
      id: 'sess_legacy',
      provider: 'claude',
      cwd: dir,
      approvalMode: 'ask',
      profileId: 'default',
    })
    db.prepare('UPDATE provider_session SET profile_id = NULL WHERE id = ?').run('sess_legacy')

    const answers = new Map(
      host.unresumableSessions().map((session) => [session.sessionId, session.foundInUserHome]),
    )
    // ⚑ **All four, and each one kills a different one-term reading.** "The adopted row says true"
    // is also satisfied by a field hard-wired to true, which empties the rail; `sess_ours_adopted`
    // is what `adopted_at` alone gets wrong; `sess_legacy` is what a NULL `profile_id` alone gets
    // wrong. Only the AND of the two answers all four.
    expect(answers.get('sess_adopted')).toBe(true)
    expect(answers.get('sess_ours')).toBe(false)
    expect(answers.get('sess_ours_adopted')).toBe(false)
    expect(answers.get('sess_legacy')).toBe(false)

    // …and the same answer reaches the library's shape, because it is the same call. A second
    // derivation here is exactly what 154 removed.
    const recorded = new Map(
      store.recorded().map((session) => [session.sessionId, session.foundInUserHome]),
    )
    expect(recorded.get('sess_adopted')).toBe(true)
    expect(recorded.get('sess_ours')).toBe(false)
  })

  it('skips a ref it can no longer parse rather than handing over something unusable', () => {
    store.create({
      id: 'sess_corrupt',
      provider: 'claude',
      cwd: dir,
      approvalMode: 'ask',
      profileId: 'default',
    })
    db.prepare('UPDATE provider_session SET external_ref = ? WHERE id = ?').run(
      'not json',
      'sess_corrupt',
    )
    expect(host.resumableSessions()).toEqual([])
    // Unusable is not the same as never-started, and the list says which — still, in words that
    // name no internal concept (151). *"The recorded provider id"* was the same family of jargon as
    // *"provider home"*, on a sentence a user meets in a 200px column.
    expect(host.unresumableSessions().map((session) => session.reason)).toEqual([
      'we can no longer read where this conversation lives, so a message here cannot carry it on',
    ])
  })

  it('shows one unsaved send’s record failure and records the next operation without reopening', async () => {
    let fail = false
    const recorded: string[] = []
    const broken = buildHost({
      store: {
        ...NULL_SESSION_STORE,
        append: (_id, _ordinal, event) => {
          if (fail) throw new Error('disk full')
          recorded.push(event.type)
        },
      },
    })
    const created = await broken.createSession({ provider: 'claude' }, sink)
    fail = true
    // The provider took the words, so the send is not refused; the window says the record failed.
    await broken.send(created.sessionId, 'first', sink)
    expect(
      sink.messages.some(
        (m) => m.event.type === 'error' && m.event.message.includes('could not save'),
      ),
    ).toBe(true)
    fail = false
    const before = recorded.length
    await broken.send(created.sessionId, 'second', sink)
    expect(recorded.length).toBeGreaterThan(before)
    await broken.close(created.sessionId, sink)
  })
})
