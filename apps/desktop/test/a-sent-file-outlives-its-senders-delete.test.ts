import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { aToolWatchingWorld } from './lib/tool-watching-world'
import { ToolWatchingResumeRuntime } from './lib/provider-double'
import { newConversationGive } from './lib/give-fixture'
import { waitFor } from './lib/f093-host'

/**
 * Card 874: a file handed to another conversation is part of that conversation too. Deleting the
 * sender leaves it readable there; deleting the receiver removes it as usual.
 */
describe('a sent file outlives its sender’s delete', () => {
  const world = aToolWatchingWorld({
    prefix: 'sent-file',
    clockStart: 9_000_000,
    runtime: ToolWatchingResumeRuntime,
    resources: true,
    claimOpened: true,
    extraDeps: () => ({ startGapMs: 5, interruptWaitMs: 40 }),
  })
  const BODY = 'the pages, as sent'

  const turnsWith = (id: string, words: string) =>
    world.rowsOf(id, 'user_turn').filter(({ event }) => event.text.includes(words))
  const undecided = (id: string): string[] => {
    const done = new Set(world.rowsOf(id, 'user_decision').map(({ event }) => event.requestId))
    return world
      .rowsOf(id, 'permission_request')
      .flatMap(({ event }) => (done.has(event.id) ? [] : [event.id]))
  }
  /** A conversation given work, parked mid-turn on its first approval card. */
  const aBusyWorker = async () => {
    const { pm, workerProfile } = await world.aPmAndItsWorkerProfile()
    const given = await world
      .toolsOf(pm)
      .call('give_work', newConversationGive(workerProfile, 'the pages', 'Write the pages.'))
    expect(given['outcome'], JSON.stringify(given)).toBe('ok')
    const worker = given['agent'] as string
    await waitFor(() => undecided(worker).length === 1, 'the worker mid-turn')
    return { pm, worker, label: given['label'] as string }
  }
  /**
   * A conversation the person opened, parked mid-turn. It can be deleted on its own: a helper goes
   * only with its tree, which a message from outside keeps whole.
   */
  const aBusyReader = async (): Promise<string> => {
    const reader = await world.personOpens('reader')
    await world.host.send(reader, 'a long piece of work', world.window)
    await waitFor(() => undecided(reader).length === 1, 'the reader mid-turn')
    return reader
  }
  /** Ends the conversation's turns until the words have reached it. */
  const reads = async (id: string, words: string) => {
    await world.unblockUntil(id, () => turnsWith(id, words).length > 0, `${id} to read ${words}`)
  }
  const aFile = (name: string): string => {
    const path = join(world.root, name)
    writeFileSync(path, BODY)
    return path
  }
  /** The id of the file the words handed to `reader` name. */
  const theFileIn = (reader: string, words: string): string => {
    const named = [...world.rowsOf(reader, 'message_queued'), ...world.rowsOf(reader, 'user_turn')]
      .map(({ event }) => event.text)
      .find((text) => text.includes(words) && /res_[0-9a-f]{32}/.test(text))
    const id = /res_[0-9a-f]{32}/.exec(named ?? '')?.[0]
    if (id === undefined) throw new Error(`no file was named to ${reader} with ${words}`)
    return id
  }
  /** What read_document gives `reader`: the kept file's bytes, or what it said instead. */
  const read = async (reader: string, resource: string): Promise<string> => {
    const said = await world.toolsOf(reader).say('read_document', { resource })
    const path = /Kept file: ([^\n]+)/.exec(said)?.[1]
    return path !== undefined && existsSync(path) ? readFileSync(path, 'utf8') : said
  }
  const deletes = async (id: string) => {
    const deleted = await world.host.deleteConversation(id, ['records'], world.window)
    expect(deleted, JSON.stringify(deleted)).toMatchObject({ done: true, left: [] })
  }

  it('shows the count when sent file names do not fit in the sender’s record', async () => {
    const worker = await aBusyReader()
    const peer = await world.personOpens('peer')
    const names = Array.from(
      { length: 10 },
      (_, index) => `${String(index)}-${'notes'.repeat(11)}.md`,
    )
    const result = await world.toolsOf(peer).call('message_agent', {
      agent: worker,
      text: 'See these pages.',
      resources: names.map(aFile),
    })
    expect(result).toMatchObject({ outcome: 'ok', delivery: 'queued' })
    expect(world.rowsOf(peer, 'message_sent').at(-1)?.event).toMatchObject({
      text: 'See these pages.\n\n10 files attached.',
      clipped: true,
    })
    await reads(worker, 'See these pages.')
    const received = turnsWith(worker, 'See these pages.').at(-1)?.event.text
    for (const name of names) expect(received).toContain(name)
  })

  it('keeps the start of a long message with file instructions and no attachments', async () => {
    const worker = await aBusyReader()
    const peer = await world.personOpens('peer')
    const instructions = Array.from(
      { length: 10 },
      () => `Read the file ${'notes'.repeat(30)}.md.`,
    )
    const text = `Instructions for later.\n\n${instructions.join('\n')}`
    const result = await world.toolsOf(peer).call('message_agent', { agent: worker, text })
    expect(result).toMatchObject({ outcome: 'ok', delivery: 'queued' })
    expect(world.rowsOf(peer, 'message_sent').at(-1)?.event).toMatchObject({
      text: text.slice(0, 1280),
      clipped: true,
    })
  })

  it('stays readable when its message was still waiting, and goes when the receiver is deleted', async () => {
    const worker = await aBusyReader()
    const peer = await world.personOpens('peer')
    const source = aFile('waiting.md')
    const sent = await world
      .toolsOf(peer)
      .call('message_agent', { agent: worker, text: 'See the notes.', resources: [source] })
    expect(sent).toMatchObject({ outcome: 'ok', delivery: 'queued' })
    rmSync(source)
    const id = theFileIn(worker, 'See the notes.')

    await deletes(peer)
    await reads(worker, 'See the notes.')
    expect(await read(worker, id)).toBe(BODY)
    const kept = world.store.resource(id)!
    const bytes = join(world.userData, 'resources', kept.sha256, kept.name)
    expect(existsSync(bytes)).toBe(true)

    // The receiver now holds it: deleting the receiver removes it.
    await deletes(worker)
    expect(world.store.resource(id)).toBeNull()
    expect(existsSync(bytes)).toBe(false)
  })

  it('stays readable when its message had already been read', async () => {
    const { worker } = await aBusyWorker()
    const peer = await world.personOpens('peer')
    await world.toolsOf(peer).call('message_agent', {
      agent: worker,
      text: 'See the notes.',
      resources: [aFile('read.md')],
    })
    await reads(worker, 'See the notes.')
    const id = theFileIn(worker, 'See the notes.')
    expect(await read(worker, id)).toBe(BODY)

    await deletes(peer)

    expect(await read(worker, id)).toBe(BODY)
  })

  it('stays readable when it came with a question', async () => {
    const { worker } = await aBusyWorker()
    const peer = await world.personOpens('peer')
    const asked = await world.toolsOf(peer).call('ask_question', {
      who_answers: 'an-agent',
      agent: worker,
      question: 'Is this layout right?',
      resources: [aFile('asked.md')],
      interrupt: false,
    })
    expect(asked['outcome'], JSON.stringify(asked)).toBe('ok')
    const id = theFileIn(worker, 'Is this layout right?')

    await deletes(peer)

    expect(await read(worker, id)).toBe(BODY)
  })

  it('stays readable when it came with an answer', async () => {
    const asker = await aBusyWorker()
    const peer = await world.personOpens('peer')
    const asked = await world.toolsOf(asker.worker).call('ask_question', {
      who_answers: 'an-agent',
      agent: peer,
      piece: asker.label,
      question: 'Which layout?',
      interrupt: false,
    })
    expect(asked['outcome'], JSON.stringify(asked)).toBe('ok')
    await reads(peer, 'Which layout?')
    const answered = await world.toolsOf(peer).call('answer_question', {
      question: asked['question'] as string,
      answers: [{ part: 'answer', answer: ['The second one.'] }],
      resources: [aFile('answer.md')],
      interrupt: false,
    })
    expect(answered['outcome'], JSON.stringify(answered)).toBe('ok')
    const id = theFileIn(asker.worker, 'The second one.')

    await deletes(peer)

    expect(await read(asker.worker, id)).toBe(BODY)
  })

  it('stays the sender’s while it lives, though the receiver is deleted first', async () => {
    const worker = await aBusyReader()
    const peer = await world.personOpens('peer')
    await world.toolsOf(peer).call('message_agent', {
      agent: worker,
      text: 'See the notes.',
      resources: [aFile('first.md')],
    })
    await reads(worker, 'See the notes.')
    const id = theFileIn(worker, 'See the notes.')

    await deletes(worker)

    expect(await read(peer, id)).toBe(BODY)
    await deletes(peer)
    expect(world.store.resource(id)).toBeNull()
  })

  it('a file nobody was sent goes with the conversation that kept it', async () => {
    const peer = await world.personOpens('peer')
    const label = world.store.piecesOwnedBy(peer)[0]?.label
    const kept = await world.toolsOf(peer).call('update_work', {
      ...(label === undefined ? {} : { piece: label }),
      resources: [aFile('own.md')],
    })
    expect(kept['outcome'], JSON.stringify(kept)).toBe('ok')
    const id = (kept['resources'] as { resource: string }[])[0]!.resource

    await deletes(peer)

    expect(world.store.resource(id)).toBeNull()
  })
})
