import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'

/**
 * Card 900: the person's delete of a group goes ahead when a conversation outside it gave one of
 * its conversations work, or when one of them added files to an outside conversation's work. The
 * outside conversations' own records stay readable. A piece the group held for an outside giver
 * ends on the giver's side as a piece a person closed. A file it added stays with that work, as the
 * work's holder's, as a sent file does: never said to be a person's. Work the group gave outside
 * still refuses the delete.
 */
describe('a group with outside work tied to it', () => {
  const world = aToolWatchingWorld({
    prefix: 'outside-work',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    resources: true,
    claimOpened: true,
    extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
  })
  const BODY = 'the notes, as kept'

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
