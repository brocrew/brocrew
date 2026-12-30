import { afterEach, describe, expect, it, vi } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { aGroupIn } from './lib/a-group-given-work'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import { createSessionStore } from '../src/main/db/session-store'
import { REQUEST_IS_OPEN } from '../src/shared/questions'

/**
 * Card 1638, the last part: before the delete's one transaction, a tree's rows go in batches,
 * those the window does not show first and the rest after, except the rows the transaction still
 * reads. It reads a conversation's folds only to find the work it holds for a giver outside the
 * tree, and its messages, routed requests and turns only when a piece of the tree carries a file.
 */
const STREAMED = 600
const FILLER = 400
const PARTLY_GONE =
  'Couldn’t finish deleting. Most of its history is already gone. Delete again to finish.'

describe('a tree delete', () => {
  const world = aToolWatchingWorld({
    prefix: 'rows-it-reads',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    resources: true,
    claimOpened: true,
    extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
  })
  afterEach(() => vi.restoreAllMocks())

  const { aGroup, gives } = aGroupIn(world)
  const rowsOfKind = (id: string, type: string) =>
    (
      world.db
        .prepare(`SELECT count(*) AS n FROM events WHERE session_id = ? AND type = ?`)
        .get(id, type) as { n: number }
    ).n
  /** `count` rows of `type`, as a conversation's later history. */
  const moreRows = (id: string, type: string, payload: string, count: number) =>
    world.db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})
         INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
         SELECT ? || '-${type}-' || hex(randomblob(6)), ?, 0, ? + i, '${type}', ?, 9000000 FROM n`,
      )
      .run(id, id, world.store.nextOrdinal(id), payload)
  const streamed = (id: string) =>
    moreRows(id, 'assistant_delta', '{"type":"assistant_delta","text":"fictional words"}', STREAMED)
  const statuses = (id: string) =>
    moreRows(id, 'status', '{"type":"status","state":"idle"}', FILLER)
  const deletes = (id: string) => world.host.deleteConversation(id, ['records'], world.window)
  const toldItsPieceEnded = (giver: string) =>
    world
      .ledger(giver)
      .some(
        (event) =>
          (event.type === 'message_queued' || event.type === 'user_turn') &&
          event.appNotice === 'a-piece-it-gave-a-person-closed',
      )

  it('names the conversations that were given work from outside, in the ways work changes hands', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    const tree = () => world.store.conversationTree(pm)
    expect(world.store.ownersOfWorkGivenFromOutside(tree())).toEqual([])
    /** The tree's conversations that hold an open piece given from outside, as the fold reads it. */
    const holdingNow = () =>
      tree().filter((owner) =>
        world.store
          .openPiecesOf(owner)
          .some((piece) => piece.giver !== null && !tree().includes(piece.giver)),
      )
    const named = () => world.store.ownersOfWorkGivenFromOutside(tree())
    const everyHolderIsNamed = () => {
      for (const owner of holdingNow()) expect(named()).toContain(owner)
    }

    // Given from outside, and open.
    const giver = await world.personOpens('outside-giver')
    const first = await gives(giver, workerProfile, helperLabel, 'the index')
    expect(holdingNow()).toEqual([helper])
    expect(named()).toEqual([helper])

    // Given again, by another outsider; given on inside the tree (a piece it gave, not outside).
    const another = await world.personOpens('another-giver')
    await gives(another, workerProfile, helperLabel, 'the map')
    const onward = await world
      .toolsOf(helper)
      .call('give_work', newConversationGive(workerProfile, 'the footer', 'Write the footer.'))
    expect(onward['outcome'], JSON.stringify(onward)).toBe('ok')
    expect(tree()).toContain(onward['agent'] as string)
    everyHolderIsNamed()
    expect(named()).toEqual([helper])

    // Withdrawn by its giver: no longer open, still named, never missed.
    const taken = await world
      .toolsOf(giver)
      .call('update_work', { piece: first.label, close: true, status: 'No longer needed.' })
    expect(taken['outcome'], JSON.stringify(taken)).toBe('ok')
    everyHolderIsNamed()
    expect(named()).toEqual([helper])

    // Its giver deleted: the piece went with it, and the owner is still named, never missed.
    const departing = await world.personOpens('departing-giver')
    await gives(departing, workerProfile, helperLabel, 'the cover')
    expect(holdingNow()).toEqual([helper])
    expect(await deletes(departing)).toMatchObject({ done: true, left: [] })
    expect(world.store.recordedOne(departing)).toBeNull()
    everyHolderIsNamed()
    expect(named()).toEqual([helper])

    // From before the work table: the rows the fold reads name the same owners without it.
    const names = named()
    world.db.pragma('foreign_keys = OFF')
    world.db.prepare('DELETE FROM work_resource WHERE work_id = ?').run(first.piece)
    world.db.prepare('DELETE FROM work WHERE id = ?').run(first.piece)
    world.db.pragma('foreign_keys = ON')
    expect(named()).toEqual(names)
    everyHolderIsNamed()
  })

  it('removes what the window does not show first, then the rest, keeping a holder’s rows', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    await gives(giver, workerProfile, helperLabel, 'the index')
    for (const id of [pm, helper]) {
      streamed(id)
      statuses(id)
    }
    // The helper only holds its piece for the outside giver; the PM holds nothing for anyone.
    const helperStatuses = rowsOfKind(helper, 'status')

    const between: { streamed: number; pm: number; helper: number }[] = []
    let reading = true
    const read = () => {
      if (!reading) return
      if (world.store.recordedOne(pm) !== null)
        between.push({
          streamed: rowsOfKind(pm, 'assistant_delta') + rowsOfKind(helper, 'assistant_delta'),
          pm: rowsOfKind(pm, 'status'),
          helper: rowsOfKind(helper, 'status'),
        })
      setImmediate(read)
    }
    setImmediate(read)
    const deleted = await deletes(pm)
    reading = false

    expect(deleted, JSON.stringify(deleted)).toMatchObject({ done: true, left: [] })
    // The PM's turns and status go, but only after everything the window does not show has gone.
    const goingEarly = between.filter((seen) => seen.pm < FILLER)
    expect(goingEarly.length).toBeGreaterThan(0)
    expect(goingEarly.every((seen) => seen.streamed === 0)).toBe(true)
    // The helper holds a piece for the outside giver, so its rows stay until the transaction.
    expect(between.every((seen) => seen.helper === helperStatuses)).toBe(true)
    expect(world.store.recordedOne(helper)).toBeNull()
    await waitFor(() => toldItsPieceEnded(giver), 'the giver to be told its piece ended')
  })

  it('removes only what the window does not show when a piece of the tree carries a file', async () => {
    const { pm, helper, piece } = await aGroup()
    for (const id of [pm, helper]) {
      streamed(id)
      statuses(id)
    }
    moreRows(helper, 'message_sent', '{"type":"message_sent","to":"elsewhere"}', 4)
    world.db
      .prepare(
        `INSERT INTO work_resource (id, work_id, role, name, sha256, bytes, created_at)
         VALUES ('res_${'a'.repeat(32)}', ?, 'input', 'notes.md', '${'b'.repeat(64)}', 1, 9000000)`,
      )
      .run(piece)
    const tree = world.store.conversationTree(pm)
    for (const stage of ['what-the-window-does-not-show', 'the-rest'] as const)
      for (const id of tree) while (world.store.removeRowsBeforeTheDelete(id, tree, stage) > 0);
    // What the file hand-over reads is read as before: every fold row and the sent messages stay.
    for (const id of [pm, helper]) {
      expect(rowsOfKind(id, 'assistant_delta')).toBe(0)
      expect(rowsOfKind(id, 'status')).toBeGreaterThanOrEqual(FILLER)
    }
    expect(rowsOfKind(helper, 'message_sent')).toBe(4)
  })

  it('keeps a file sent on to a conversation outside the tree when the host’s delete stops at its first batch and the receiver is deleted instead', async () => {
    const { pm, helper, piece } = await aGroup()
    const receiver = await world.personOpens('receiver')
    const sent = `res_${'e'.repeat(32)}`
    for (const id of [pm, helper]) streamed(id)
    world.db
      .prepare(
        `INSERT INTO work_resource (id, work_id, role, name, sha256, bytes, created_at)
         VALUES (?, ?, 'input', 'notes.md', '${'f'.repeat(64)}', 1, 9000000)`,
      )
      .run(sent, piece)
    moreRows(helper, 'message_sent', JSON.stringify({ type: 'message_sent', to: receiver }), 1)
    moreRows(
      receiver,
      'user_turn',
      JSON.stringify({ type: 'user_turn', text: `the notes, ${sent}`, relayedFrom: helper }),
      1,
    )
    const fileWith = () =>
      (
        world.db.prepare('SELECT work_id FROM work_resource WHERE id = ?').get(sent) as
          { work_id: string } | undefined
      )?.work_id

    // The app stops the tree's delete at its first batch.
    const removing = world.store.removeRowsBeforeTheDelete.bind(world.store)
    let removed = 0
    vi.spyOn(world.store, 'removeRowsBeforeTheDelete').mockImplementation((...args) => {
      if (removed >= 1) throw new Error('the app quit')
      const went = removing(...args)
      if (went > 0) removed++
      return went
    })
    const first = await deletes(pm)
    vi.restoreAllMocks()
    expect(first.done && first.recordsKept).toBe(PARTLY_GONE)
    expect(fileWith()).toBe(piece)

    // The person deletes the receiver and keeps the tree.
    expect(await deletes(receiver)).toMatchObject({ done: true, recordsKept: null })
    expect(world.store.recordedOne(receiver)).toBeNull()
    expect(fileWith()).toBe(piece)
    expect(world.store.recordedOne(pm)).not.toBeNull()
  })

  it('finds a piece given after its rows went', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    statuses(pm)
    statuses(helper)
    const tree = world.store.conversationTree(pm)
    for (const stage of ['what-the-window-does-not-show', 'the-rest'] as const)
      for (const id of tree) while (world.store.removeRowsBeforeTheDelete(id, tree, stage) > 0);
    expect(rowsOfKind(helper, 'status')).toBe(0)

    const giver = await world.personOpens('outside-giver')
    await gives(giver, workerProfile, helperLabel, 'the index')
    expect(world.store.ownersOfWorkGivenFromOutside(tree)).toEqual([helper])
    expect(
      world.store
        .openPiecesOf(helper)
        .filter((one) => one.giver === giver)
        .map((one) => one.state),
    ).toHaveLength(1)
    expect(await deletes(pm)).toMatchObject({ done: true, recordsKept: null })
    expect(world.store.recordedOne(helper)).toBeNull()
    await waitFor(() => toldItsPieceEnded(giver), 'the giver to be told its piece ended')
  })

  it('refuses a second delete of the tree, or of a conversation in it, while the first one runs', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    await gives(giver, workerProfile, helperLabel, 'the index')
    for (const id of [pm, helper]) {
      streamed(id)
      statuses(id)
    }
    // Someone closes the dialog and deletes again, once the first delete is part way.
    const removing = world.store.removeRowsBeforeTheDelete.bind(world.store)
    let again: Promise<unknown>[] = []
    vi.spyOn(world.store, 'removeRowsBeforeTheDelete').mockImplementation((...args) => {
      if (again.length === 0) again = [deletes(pm), deletes(helper)]
      return removing(...args)
    })
    const first = await deletes(pm)
    vi.restoreAllMocks()
    expect(first, JSON.stringify(first)).toMatchObject({ done: true, left: [], recordsKept: null })
    const refused = {
      done: false,
      refusal: 'This conversation is already being archived or deleted.',
    }
    const [again1, again2] = await Promise.all(again)
    expect(again1).toEqual(refused)
    // A helper is deleted only with its tree: its own words, and still nothing was started.
    expect(again2).toMatchObject({ done: false })
    expect((again2 as { refusal: string }).refusal).toContain('was started as a helper')
    expect(world.store.recordedOne(helper)).toBeNull()
    await waitFor(() => toldItsPieceEnded(giver), 'the giver to be told its piece ended')
    // Told once, and what is true: its piece ended.
    expect(
      world
        .ledger(giver)
        .filter((event) => event.type === 'message_queued' && event.appNotice !== undefined),
    ).toHaveLength(1)
  })

  /** Delivered messages: each queued, with who it came from, and then sent. */
  const delivered = (id: string, count: number) => {
    const insert = world.db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, ?, ?, 9000000)`,
    )
    world.db.transaction(() => {
      for (let n = 0; n < count; n++) {
        const messageId = `${id}-delivered-${n}`
        insert.run(
          `${messageId}-q`,
          id,
          world.store.nextOrdinal(id),
          'message_queued',
          JSON.stringify({
            type: 'message_queued',
            messageId,
            text: `A note ${messageId}.`,
            kind: 'work',
            relayedFrom: 'elsewhere',
          }),
        )
        insert.run(
          `${messageId}-u`,
          id,
          world.store.nextOrdinal(id),
          'message_unqueued',
          JSON.stringify({ type: 'message_unqueued', messageId, reason: 'sent' }),
        )
      }
    })()
  }

  /** Questions routed up and answered: each a routed row and then its resolution. */
  const answeredQuestions = (id: string, count: number) => {
    const insert = world.db.prepare(
      `INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
       VALUES (?, ?, 0, ?, ?, ?, 9000000)`,
    )
    world.db.transaction(() => {
      for (let n = 0; n < count; n++) {
        const requestId = `${id}-answered-${n}`
        insert.run(
          `${requestId}-r`,
          id,
          world.store.nextOrdinal(id),
          'request_routed',
          JSON.stringify({
            type: 'request_routed',
            requestId,
            to: 'an-agent',
            parent: 'elsewhere',
          }),
        )
        insert.run(
          `${requestId}-d`,
          id,
          world.store.nextOrdinal(id),
          'request_resolved',
          JSON.stringify({ type: 'request_resolved', id: requestId }),
        )
      }
    })()
  }
  const openQuestions = (id: string) =>
    world.store
      .routedRequestsOf(id)
      .filter((request) => REQUEST_IS_OPEN[request.state])
      .map((request) => request.requestId)

  const cuts = [
    // About eight batches in all without a file, four with one (the rest stays until the end).
    { files: false, stopAfter: 1 },
    { files: false, stopAfter: 4 },
    { files: false, stopAfter: 7 },
    { files: true, stopAfter: 1 },
    { files: true, stopAfter: 2 },
    { files: true, stopAfter: 3 },
  ]

  const kindsOf = (id: string) =>
    Object.fromEntries(
      (
        world.db
          .prepare(`SELECT type, count(*) AS n FROM events WHERE session_id = ? GROUP BY type`)
          .all(id) as { type: string; n: number }[]
      ).map(({ type, n }) => [type, n]),
    )

  /**
   * A tree with history, a stopped turn and messages waiting, whose delete ends after `stopAfter`
   * batches: because the app ends while it runs, or because it fails there.
   */
  const aCutDelete = async ({ files, stopAfter }: (typeof cuts)[number], ends: boolean) => {
    const { pm, helper, helperLabel, piece, workerProfile } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    await gives(giver, workerProfile, helperLabel, 'the index')
    const other = await world.personOpens('bystander')
    for (const id of [pm, helper]) {
      streamed(id)
      statuses(id)
      delivered(id, 40)
      answeredQuestions(id, 20)
      moreRows(
        id,
        'message_queued',
        '{"type":"message_queued","messageId":"m-1","text":"A held note.","kind":"work"}',
        3,
      )
    }
    if (files)
      world.db
        .prepare(
          `INSERT INTO work_resource (id, work_id, role, name, sha256, bytes, created_at)
           VALUES ('res_${'c'.repeat(32)}', ?, 'input', 'notes.md', '${'d'.repeat(64)}', 1, 9000000)`,
        )
        .run(piece)
    const waiting = (id: string) => world.store.messagesWaitingIn(id).map((row) => row.text)
    const waitingBefore = { pm: waiting(pm), helper: waiting(helper) }
    const openBefore = { pm: openQuestions(pm), helper: openQuestions(helper) }
    expect(waitingBefore.pm.every((text) => text.includes('held note'))).toBe(true)

    const removing = world.store.removeRowsBeforeTheDelete.bind(world.store)
    let removed = 0
    let before: Record<string, number>[] = []
    vi.spyOn(world.store, 'removeRowsBeforeTheDelete').mockImplementation((...args) => {
      if (removed >= stopAfter) {
        before = [pm, helper, giver, other].map(kindsOf)
        if (ends) void world.host.closeAll()
        throw new Error('no more rows go')
      }
      const went = removing(...args)
      if (went > 0) removed++
      return went
    })
    const first = await deletes(pm)
    vi.restoreAllMocks()
    expect(first, JSON.stringify(first)).toMatchObject({ done: true })
    expect(first.done && first.recordsKept).toBe(PARTLY_GONE)
    return { pm, helper, giver, other, before, waiting, waitingBefore, openBefore }
  }

  // An ordinary quit waits for the delete to end.
  describe.each(cuts)('a crash after $stopAfter batches, with files kept: $files', (cut) => {
    it('sends what waits once and no delivered message again, tells no one anything false, and deleting again finishes', async () => {
      const { pm, helper, giver, other, before, waiting, waitingBefore, openBefore } =
        await aCutDelete(cut, true)

      const noneNewlyWaiting = () => {
        for (const [id, before, open] of [
          [pm, waitingBefore.pm, openBefore.pm],
          [helper, waitingBefore.helper, openBefore.helper],
        ] as const) {
          expect(waiting(id).filter((text) => !before.includes(text))).toEqual([])
          // And no answered question reads as open again.
          expect(openQuestions(id).filter((request) => !open.includes(request))).toEqual([])
        }
      }
      noneNewlyWaiting()

      const said = (id: string) => world.rowsOf(id, 'user_turn').map(({ event }) => event.text)
      const saidBefore = { pm: said(pm).length, helper: said(helper).length }
      await world.host.closeAll()
      world.store = createSessionStore(world.db, world.tick)
      world.host = world.buildHost()
      // No message that was delivered reads as waiting again, so none can go out a second time.
      noneNewlyWaiting()
      for (const [id, waited, from] of [
        [pm, waitingBefore.pm, saidBefore.pm],
        [helper, waitingBefore.helper, saidBefore.helper],
      ] as const) {
        await waitFor(() => waiting(id).length === 0, `what waits in ${id} to go`)
        const since = said(id).slice(from)
        for (const text of new Set(waited))
          expect(since.filter((turn) => turn.includes(text))).toHaveLength(1)
      }
      // What opening the app writes into a conversation nobody deleted is all it writes here.
      const [, , inGiver, inOther] = [pm, helper, giver, other].map((id, at) =>
        Object.fromEntries(
          Object.entries(kindsOf(id)).flatMap(([type, n]) =>
            n === (before[at]![type] ?? 0) ? [] : [[type, n - (before[at]![type] ?? 0)]],
          ),
        ),
      )
      expect(inGiver).toEqual(inOther)
      expect(toldItsPieceEnded(giver)).toBe(false)

      expect(await deletes(pm)).toMatchObject({ done: true, recordsKept: null })
      expect(world.store.recordedOne(helper)).toBeNull()
      await waitFor(() => toldItsPieceEnded(giver), 'the giver to be told its piece ended')
    })
  })

  describe.each(cuts)(
    'a delete that fails after $stopAfter batches, then a quit, with files kept: $files',
    (cut) => {
      it('goes on after opening as it does without a quit: what waits goes once, and deleting again finishes', async () => {
        const { pm, helper, giver, waiting, waitingBefore, openBefore } = await aCutDelete(
          cut,
          false,
        )
        // The failed delete lets the helper start again for what waits, and the quit cuts that start.
        await world.host.closeAll()
        expect({ pm: waiting(pm), helper: waiting(helper) }).toEqual(waitingBefore)
        world.store = createSessionStore(world.db, world.tick)
        world.host = world.buildHost()
        // The delete had removed the row that closed its question, so it still reads as open.
        expect(openQuestions(helper)).toEqual(openBefore.helper)

        const words = new Set(waitingBefore.helper)
        expect(words.size).toBe(2)
        await waitFor(() => waiting(helper).length === 0, 'what waits to go')
        const turns = world.rowsOf(helper, 'user_turn').map(({ event }) => event.text)
        for (const text of words)
          expect(turns.filter((turn) => turn.includes(text))).toHaveLength(1)
        expect(toldItsPieceEnded(giver)).toBe(false)

        expect(await deletes(pm)).toMatchObject({ done: true, recordsKept: null })
        expect(world.store.recordedOne(helper)).toBeNull()
        await waitFor(() => toldItsPieceEnded(giver), 'the giver to be told its piece ended')
      })
    },
  )
})
