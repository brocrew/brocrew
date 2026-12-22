import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { aToolWatchingWorld, type ToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'
import { createSessionStore } from '../src/main/db/session-store'
import { THE_APP_ITSELF } from '../src/main/runtime/conversation-caller'
import { workUndriven } from '../src/main/runtime/reply-rails'
import { theMessagesOf } from '../src/shared/runtime-ipc'

/**
 * Card 900: the person's delete of a group goes ahead when a conversation outside it gave one of
 * its conversations work, or when one of them added files to an outside conversation's work. The
 * outside conversations' own records stay readable. A piece the group held for an outside giver
 * ends on the giver's side as a piece a person closed, and what the giver had not yet read about it
 * is taken back, even across a relaunch. A file it added stays with that work, as the work's
 * holder's, as a sent file does: never said to be a person's. Work an outside conversation holds
 * below the group's own is taken back for its holder as a person takes work back, then deleted with
 * the group.
 */
const worldOptions = {
  clockStart: 9_000_000,
  runtime: ToolWatchingResumeRuntime,
  resources: true,
  claimOpened: true,
  extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
}

/** What each test does to its world. */
function inThe(world: ToolWatchingWorld) {
  /** A group: a PM and the helper it gave work to, parked mid-turn. */
  const aGroup = async () => {
    const { pm, workerProfile } = await world.aPmAndItsWorkerProfile()
    const given = await world
      .toolsOf(pm)
      .call('give_work', newConversationGive(workerProfile, 'the pages', 'Write the pages.'))
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    const helper = given['agent'] as string
    await waitFor(() => world.rowsOf(helper, 'permission_request').length > 0, 'its turn')
    return { pm, helper, helperLabel: given['label'] as string, workerProfile }
  }
  /** `giver` gives the conversation `label` names a piece; its id and label. */
  const gives = async (giver: string, profile: string, label: string, title: string) => {
    const given = await world.toolsOf(giver).call('give_work', {
      profile,
      to: label,
      title,
      brief: `Do ${title}.`,
      definition_of_done: `${title} is done.`,
    })
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    return { piece: given['piece'] as string, label: given['label'] as string }
  }
  /** 'ok', or the words the person is refused with. */
  const whatDeletingSays = (id: string): string => {
    const verdict = world.host.deleteVerdict(id)
    return verdict.ok ? 'ok' : verdict.refusal
  }
  const deletes = async (id: string) => {
    const deleted = await world.host.deleteConversation(id, ['records'], world.window)
    expect(deleted, JSON.stringify(deleted)).toMatchObject({ done: true, left: [] })
  }
  /** What `reader`'s own tools read of its records: its tasks and its own transcript. */
  const itsRecordsRead = async (reader: string) => {
    expect(world.store.recordedOne(reader)).not.toBeNull()
    expect(await world.toolsOf(reader).call('list_tasks', { state: 'all' })).not.toMatchObject({
      outcome: 'refused',
    })
    expect(
      await world.toolsOf(reader).call('read_transcript', { agent: reader, turns_back: 20 }),
    ).not.toMatchObject({ outcome: 'refused' })
    expect(() => world.ledger(reader)).not.toThrow()
  }
  /** Whether `reader` was told, in an app notice of `kind`, words starting with `words`. */
  const told = (reader: string, kind: string, words: string) =>
    world
      .ledger(reader)
      .some(
        (event) =>
          (event.type === 'message_queued' || event.type === 'user_turn') &&
          event.appNotice === kind &&
          event.text.startsWith(words),
      )
  return { aGroup, gives, whatDeletingSays, deletes, itsRecordsRead, told }
}

describe('a group with outside work tied to it', () => {
  const world = aToolWatchingWorld({ prefix: 'outside-work', ...worldOptions })
  const { aGroup, gives, whatDeletingSays, deletes, itsRecordsRead, told } = inThe(world)
  const BODY = 'the notes, as kept'

  /** What read_document gives `reader`: the kept file's bytes, or what it said instead. */
  const read = async (reader: string, resource: string): Promise<string> => {
    const said = await world.toolsOf(reader).say('read_document', { resource })
    const path = /Kept file: ([^\n]+)/.exec(said)?.[1]
    return path !== undefined && existsSync(path) ? readFileSync(path, 'utf8') : said
  }

  it('can be deleted when an outside conversation gave one of its conversations work', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    const outside = await gives(giver, workerProfile, helperLabel, 'the index')

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)
    expect(world.store.recordedOne(helper)).toBeNull()
    await itsRecordsRead(giver)

    // The giver hears the piece ended as one a person closed: the existing ending and its words.
    await waitFor(
      () =>
        world
          .ledger(giver)
          .some(
            (event) =>
              (event.type === 'message_queued' || event.type === 'user_turn') &&
              event.appNotice === 'a-piece-it-gave-a-person-closed' &&
              event.text.startsWith(`A person closed ${outside.label}`),
          ),
      'the giver to be told its piece ended',
    )
  })

  it('decides the same when the rows its delete does not read go first (card 1638)', async () => {
    /** 1,500 rows no decision of the delete reads, at the end of `id`'s ledger. */
    const unreadRows = (id: string) =>
      world.db
        .prepare(
          `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 1499)
           INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at)
           SELECT ? || '-unread-' || i, ?, 0, ? + i, 'tool_result',
                  '{"type":"tool_result","output":"fictional"}', 9000000 FROM n`,
        )
        .run(id, id, world.store.nextOrdinal(id))
    /** A group given work and asked a question from outside, deleted; what its giver then holds. */
    const decided = async (batched: boolean) => {
      const { pm, helper, helperLabel, workerProfile } = await aGroup()
      const giver = await world.personOpens(`outside-giver-${String(batched)}`)
      await gives(giver, workerProfile, helperLabel, 'the index')
      const asked = await world.toolsOf(giver).call('ask_question', {
        who_answers: 'an-agent',
        agent: helperLabel,
        question: 'Which fictional tone?',
      })
      expect(asked['outcome'], JSON.stringify(asked)).not.toBe('refused')
      unreadRows(pm)
      unreadRows(helper)
      const inOneGo = batched
        ? null
        : vi.spyOn(world.store, 'removeRowsBeforeTheDelete').mockReturnValue(0)
      await deletes(pm)
      inOneGo?.mockRestore()
      await waitFor(
        () => told(giver, 'a-piece-it-gave-a-person-closed', 'A person closed'),
        'the giver to be told its piece ended',
      )
      await waitFor(
        () => world.rowsOf(giver, 'question_recipient_ended').length > 0,
        'its question to end',
      )
      return {
        ended: world.rowsOf(giver, 'question_recipient_ended').map(({ event }) => ({
          ...event,
          requestId: 'its question',
          recipient: event.recipient === helper ? 'the helper' : event.recipient,
        })),
        notices: world
          .ledger(giver)
          .flatMap((event) =>
            (event.type === 'message_queued' || event.type === 'user_turn') &&
            event.appNotice !== undefined
              ? [event.appNotice]
              : [],
          ),
        pieces: world.store.piecesOwnedBy(giver).map((one) => one.state),
      }
    }
    const inOneTransaction = await decided(false)
    expect(await decided(true)).toEqual(inOneTransaction)
  })

  it('can be deleted when one of its conversations added files to outside work', async () => {
    const { pm, helper } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    const holder = await world.personOpens('outside-holder')
    const outside = await gives(
      giver,
      'outside-holder',
      world.store.rootOf(holder)!.label,
      'the map',
    )
    const path = join(world.root, 'notes.md')
    writeFileSync(path, BODY)
    const closed = await world.toolsOf(helper).call('update_work', {
      piece: outside.label,
      close: true,
      status: 'Closed with the notes.',
      resources: [path],
    })
    expect(closed['outcome'], JSON.stringify(closed)).toBe('ok')
    const [file] = world.store.resourcesOf(outside.piece)
    expect(file?.addedBy).toBe(helper)

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)
    expect(world.store.recordedOne(helper)).toBeNull()
    for (const other of [giver, holder]) await itsRecordsRead(other)

    // The file stays with the outside work, as its holder's: never said to be a person's.
    expect(world.store.resourcesOf(outside.piece)).toEqual([{ ...file, addedBy: holder }])
    expect(await read(holder, file!.resource)).toBe(BODY)
    const found = await world.toolsOf(holder).call('find_files', { words: 'notes' })
    expect(found['files']).toMatchObject([
      { resource: file!.resource, added_by: { profile: 'outside-holder' } },
    ])
    expect(await world.toolsOf(holder).say('find_files', { words: 'notes' })).not.toContain(
      'by a person',
    )
  })

  it('takes back each outside piece below its work for its holder, deepest first, then deletes it', async () => {
    const { pm, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    const footer = await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    // The holder takes on a person's request under the footer: a second outside piece, one deeper.
    await world.host.sendInterrupting(holder, 'Please take on this new request.', world.window)
    const taken = await world.toolsOf(holder).call('take_on_work', {
      title: 'the index',
      brief: 'Index the footer.',
      definition_of_done: 'The index is done.',
    })
    expect(taken['outcome'], JSON.stringify(taken)).toBe('ok')
    const index = world.store.piecesOwnedBy(holder).find((one) => one.label === taken['label'])!
    expect(world.store.workById(index.piece)?.parent).toBe(footer.piece)

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)

    for (const one of [footer.piece, index.piece]) expect(world.store.workById(one)).toBeNull()
    await itsRecordsRead(holder)
    // Each was taken back in the holder's own record, deepest first, as a person takes one back.
    expect(world.rowsOf(holder, 'work_taken_back').map(({ event }) => event.piece)).toEqual([
      index.piece,
      footer.piece,
    ])
    await waitFor(
      () =>
        world
          .ledger(holder)
          .some(
            (event) =>
              (event.type === 'message_queued' || event.type === 'user_turn') &&
              event.appNotice === 'a-piece-a-person-took-back' &&
              event.text.startsWith(`A person took back ${footer.label}`),
          ),
      'the holder to be told the footer was taken back',
    )
    // Taken back after it, the index is never named to the holder as still its own.
    const said = world.ledger(holder).map((event) => ('text' in event ? String(event.text) : ''))
    expect(said.filter((text) => text.includes('are still yours'))).toEqual([])
  })

  it('names nothing of the group’s as still the holder’s, when it held a piece below the holder’s', async () => {
    const { pm, helperLabel, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    const footer = await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    // The holder gives a piece of the footer back into the group, to its helper.
    const margin = await gives(holder, workerProfile, helperLabel, 'the margin')
    expect(world.store.workById(margin.piece)?.parent).toBe(footer.piece)

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)

    await waitFor(
      () =>
        told(holder, 'a-piece-a-person-took-back', `A person took back ${footer.label}`) &&
        told(holder, 'a-piece-it-gave-a-person-closed', `A person closed ${margin.label}`),
      'the holder to be told both ended',
    )
    const said = world.ledger(holder).map((event) => ('text' in event ? String(event.text) : ''))
    expect(said.filter((text) => text.includes('are still yours'))).toEqual([])
  })

  it('takes nothing back when the delete fails, and the next delete finishes it', async () => {
    const { pm, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    const footer = await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    const failing = vi.spyOn(world.store, 'deleteTheTree').mockImplementationOnce(() => {
      throw new Error('a fictional fault')
    })
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const failed = await world.host.deleteConversation(pm, ['records'], world.window)
    failing.mockRestore()
    warned.mockRestore()

    // Its history went first, as the delete says, but nothing below it was taken back.
    expect(failed).toMatchObject({
      done: true,
      recordsKept: expect.stringContaining('Most of its history is already gone'),
    })
    const piece = world.store.piecesOwnedBy(holder).find((one) => one.piece === footer.piece)
    expect(piece?.state).not.toBe('withdrawn')
    expect(world.rowsOf(holder, 'work_taken_back')).toEqual([])
    expect(told(holder, 'a-piece-a-person-took-back', 'A person took back')).toBe(false)

    await deletes(pm)
    expect(world.rowsOf(holder, 'work_taken_back')).toHaveLength(1)
    await waitFor(
      () => told(holder, 'a-piece-a-person-took-back', `A person took back ${footer.label}`),
      'the holder to be told the footer was taken back',
    )
  })
})

describe('a group deleted while its outside giver is stopped', () => {
  const world = aToolWatchingWorld({ prefix: 'outside-work-relaunch', ...worldOptions })
  const { aGroup, gives, whatDeletingSays, deletes } = inThe(world)
  const NOT_WORKED_ON = 'is not being worked on'
  const aboutIt = (text: string) => text.includes(NOT_WORKED_ON)
  const stillWaitingFor = (id: string) =>
    world.store.messagesWaitingIn(id).filter((row) => aboutIt(row.text))
  const read = (id: string): string[] =>
    world
      .ledger(id)
      .flatMap((event) =>
        event.type === 'user_turn' ? theMessagesOf(event).map((one) => one.text) : [],
      )
  /** The app tells `giver` the piece is undriven, in the words and facts its push carries. */
  const tellsItUndriven = async (
    giver: string,
    piece: { piece: string; label: string },
    owner: string,
  ) => {
    const told = await world.host.queueMessage(
      giver,
      `${piece.label} ${NOT_WORKED_ON}: its turn ended with no reply.`,
      THE_APP_ITSELF,
      [],
      'notice',
      { report: workUndriven({ ...piece, owner }, 'turn_ended') },
    )
    expect(told.outcome).toBe('queued')
  }

  it('takes back what the giver had not read about the piece across a relaunch, and the giver reads its close', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    const outside = await gives(giver, workerProfile, helperLabel, 'the index')
    // The giver is busy in a turn of its own when the app tells it the piece is undriven, so the
    // notice waits unread, through a quit and a relaunch.
    await world.host.send(giver, 'a long piece of work', world.window)
    await waitFor(() => world.rowsOf(giver, 'permission_request').length > 0, 'the giver’s turn')
    await tellsItUndriven(giver, outside, helper)
    await world.host.closeAll()
    world.store = createSessionStore(world.db, world.tick)
    world.host = world.buildHost()
    expect(stillWaitingFor(giver)).toHaveLength(1)

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)

    // Taken back at the delete, saying why, as a person's close takes it back.
    expect(stillWaitingFor(giver)).toEqual([])
    const takenBack = world
      .rowsOf(giver, 'message_unqueued')
      .map(({ event }) => event)
      .filter((event) => aboutIt(event.text))
    expect(takenBack).toMatchObject([
      {
        reason: 'retracted',
        detail:
          'taken back by this app before it was read, because it was no longer true: the person took that work back',
      },
    ])
    // Its next start is sent the close, and never the notice.
    await world.host.send(giver, 'what is new?', world.window)
    const sent = (about: (text: string) => boolean) =>
      world
        .rowsOf(giver, 'message_unqueued')
        .some(({ event }) => event.reason === 'sent' && about(event.text))
    await waitFor(
      () => sent((text) => text.startsWith(`A person closed ${outside.label}`)),
      'the giver to be sent its close',
    )
    expect(sent(aboutIt)).toBe(false)
    expect(read(giver).filter(aboutIt)).toEqual([])
  })

  it('records no take-back of a notice its provider accepted, though the receipt was not written', async () => {
    const { pm, helper, helperLabel, workerProfile } = await aGroup()
    const giver = await world.personOpens('outside-giver')
    const outside = await gives(giver, workerProfile, helperLabel, 'the index')
    await world.host.send(giver, 'a long piece of work', world.window)
    await waitFor(() => world.rowsOf(giver, 'permission_request').length > 0, 'the giver’s turn')
    await tellsItUndriven(giver, outside, helper)
    const [notice] = stillWaitingFor(giver)
    // Its provider takes the notice in a turn whose receipt cannot be written, and the giver then
    // stops: the row stays open, and this run knows the notice went out. Reaching that write
    // failure takes a handed-over question whose receipt fails twice, so this does what its
    // release does: the notice is recorded as accepted and leaves the mailbox.
    const host = world.host
    const session = host['slots'].get(giver)!.session!
    const queued = session.mailbox.find((one) => one.id === notice!.messageId)!
    host['acceptedWithoutReceipt'].set(giver, new Set([queued.id]))
    host['heldQueue'].takeQueued(session, queued)
    await world.host.close(giver, world.window)
    expect(stillWaitingFor(giver).map((row) => row.messageId)).toEqual([queued.id])

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)

    const endings = world
      .rowsOf(giver, 'message_unqueued')
      .filter(({ event }) => event.messageId === notice!.messageId)
    expect(endings).toEqual([])
  })
})

describe('a group deleted while its outside piece’s holder has not read what it was sent', () => {
  const world = aToolWatchingWorld({ prefix: 'outside-brief', ...worldOptions })
  const { aGroup, gives, whatDeletingSays, deletes, itsRecordsRead, told } = inThe(world)
  const read = (id: string): string[] =>
    world
      .ledger(id)
      .flatMap((event) =>
        event.type === 'user_turn' ? theMessagesOf(event).map((one) => one.text) : [],
      )
  /** The group gives a busy outside holder the footer, so its brief waits unread. */
  const aBusyHolderGivenTheFooter = async () => {
    const group = await aGroup()
    const holder = await world.personOpens(group.workerProfile)
    await world.host.send(holder, 'a long piece of work', world.window)
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    const footer = await gives(
      group.pm,
      group.workerProfile,
      world.store.rootOf(holder)!.label,
      'the footer',
    )
    const brief = () =>
      world.store.messagesWaitingIn(holder).filter((row) => row.piece === footer.piece)
    expect(brief()).toHaveLength(1)
    return { ...group, holder, footer, brief }
  }

  it('takes back a new brief its holder had not read across a relaunch, and tells it the piece went', async () => {
    const { pm, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    const footer = await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    // A new brief for the footer waits for the busy holder's next input: nothing starts it for that.
    const rebriefed = await world
      .toolsOf(pm)
      .call('update_work', { piece: footer.label, brief: 'Do the footer in blue.' })
    expect(rebriefed['outcome'], JSON.stringify(rebriefed)).toBe('ok')
    const newBrief = () =>
      world.store.messagesWaitingIn(holder).filter((row) => row.text.includes('in blue'))
    expect(newBrief()).toHaveLength(1)
    await world.host.closeAll()
    world.store = createSessionStore(world.db, world.tick)
    world.host = world.buildHost()
    expect(newBrief()).toHaveLength(1)

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)

    expect(newBrief()).toEqual([])
    expect(world.rowsOf(holder, 'work_taken_back').map(({ event }) => event.piece)).toEqual([
      footer.piece,
    ])
    await world.host.send(holder, 'what is new?', world.window)
    const sent = (about: (text: string) => boolean) =>
      world
        .rowsOf(holder, 'message_unqueued')
        .some(({ event }) => event.reason === 'sent' && about(event.text))
    await waitFor(
      () => sent((text) => text.startsWith(`A person took back ${footer.label}`)),
      'the holder to be sent that the footer was taken back',
    )
    expect(sent((text) => text.includes('in blue'))).toBe(false)
    expect(read(holder).filter((text) => text.includes('in blue'))).toEqual([])
    await itsRecordsRead(holder)
  })

  it('never sends a new brief whose piece is gone, even when its ending was not written', async () => {
    const { pm, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    const footer = await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    await world.toolsOf(pm).call('update_work', { piece: footer.label, brief: 'Do it in blue.' })
    const newBrief = () =>
      world.store.messagesWaitingIn(holder).filter((row) => row.text.includes('in blue'))
    expect(newBrief()).toHaveLength(1)
    await world.host.closeAll()
    world.store = createSessionStore(world.db, world.tick)
    world.host = world.buildHost()
    // The ending the delete writes for it after its commit fails, so its row stays open.
    const host = world.host['pieceEndings']
    vi.spyOn(host, 'takeBackTheHeldMessages').mockReturnValueOnce(false)
    await deletes(pm)
    expect(newBrief()).toHaveLength(1)

    await world.host.send(holder, 'what is new?', world.window)
    await waitFor(() => newBrief().length === 0, 'the new brief to end at the holder’s start')
    const ended = world
      .rowsOf(holder, 'message_unqueued')
      .filter(({ event }) => event.text.includes('in blue'))
      .map(({ event }) => event.reason)
    expect(ended).toEqual(['abandoned'])
    expect(read(holder).filter((text) => text.includes('in blue'))).toEqual([])
  })

  it('records no take-back of a brief its provider accepted, though the receipt was not written', async () => {
    const { pm, holder, footer, brief } = await aBusyHolderGivenTheFooter()
    const [held] = brief()
    // As the failed-receipt release leaves it: recorded as accepted and out of the mailbox, its row
    // still open; the holder then stops.
    const host = world.host
    const session = host['slots'].get(holder)!.session!
    const queued = session.mailbox.find((one) => one.id === held!.messageId)!
    host['acceptedWithoutReceipt'].set(holder, new Set([queued.id]))
    host['heldQueue'].takeQueued(session, queued)
    await world.host.close(holder, world.window)
    expect(brief().map((row) => row.messageId)).toEqual([queued.id])

    expect(whatDeletingSays(pm)).toBe('ok')
    await deletes(pm)

    const endings = world
      .rowsOf(holder, 'message_unqueued')
      .filter(({ event }) => event.messageId === queued.id)
    expect(endings).toEqual([])
    // Its provider took the brief, so the holder is told the footer was taken back.
    await waitFor(
      () => told(holder, 'a-piece-a-person-took-back', `A person took back ${footer.label}`),
      'the holder to be told the footer was taken back',
    )
  })
})

describe('a take-back with nothing to wait for', () => {
  const world = aToolWatchingWorld({ prefix: 'take-back-tick', ...worldOptions })
  const { aGroup, gives } = inThe(world)

  it('writes its ending before it yields', async () => {
    const { pm, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    const footer = await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    await waitFor(() => world.rowsOf(holder, 'permission_request').length > 0, 'the holder’s turn')
    const taking = world.host.takeBackForAPerson(footer.piece, world.window)
    // Nothing awaited yet: the ending is down in the same tick, as a take-back has always written it.
    expect(world.rowsOf(holder, 'work_taken_back').map(({ event }) => event.piece)).toEqual([
      footer.piece,
    ])
    expect(await taking).toMatchObject({ ok: true })
  })
})
