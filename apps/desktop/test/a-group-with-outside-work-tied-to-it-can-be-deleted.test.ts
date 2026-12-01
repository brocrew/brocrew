import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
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
 * holder's, as a sent file does: never said to be a person's. Work the group gave outside still
 * refuses the delete.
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
    const deleted = await world.host.deleteConversation(id, ['records'])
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
  return { aGroup, gives, whatDeletingSays, deletes, itsRecordsRead }
}

describe('a group with outside work tied to it', () => {
  const world = aToolWatchingWorld({ prefix: 'outside-work', ...worldOptions })
  const { aGroup, gives, whatDeletingSays, deletes, itsRecordsRead } = inThe(world)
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

  it('is still refused when an outside conversation holds work it gave', async () => {
    const { pm, workerProfile } = await aGroup()
    const holder = await world.personOpens(workerProfile)
    await gives(pm, workerProfile, world.store.rootOf(holder)!.label, 'the footer')
    expect(whatDeletingSays(pm)).toContain('holds work that')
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
        detail: expect.stringMatching(/^taken back by this app before it was read, because/),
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
    const host = world.host as unknown as {
      acceptedWithoutReceipt: Map<string, Set<string>>
      slots: Map<string, { session: { mailbox: { id: string }[] } | null }>
      takeQueued(session: unknown, queued: unknown): void
    }
    const session = host.slots.get(giver)!.session!
    const queued = session.mailbox.find((one) => one.id === notice!.messageId)!
    host.acceptedWithoutReceipt.set(giver, new Set([queued.id]))
    host.takeQueued(session, queued)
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
