import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deferred } from './helpers/quit-open-list-cases'
import { forestOf } from './lib/forest-of-host'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { claudeProjectDirName } from '@brobot2/runtime/claude'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { RecordingSink } from './lib/host-fixture'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { CapturingRuntime, F093World, waitFor } from './lib/f093-host'

/**
 * Archiving and deleting a conversation, read off the real host and store.
 *
 * Archive keeps everything, stops what runs and takes the conversation and its helpers out of the
 * rail and Team; All conversations still lists it, marked, and restoring brings it back. Something
 * given to it brings it back too. Delete removes only the parts a person ticks, from a list read
 * first: a helper only with the conversation that gave it work, never one another conversation
 * also used.
 */

let world: F093World
let host: RuntimeHost

beforeEach(() => {
  world = new F093World()
  host = world.buildHost(false)
})

afterEach(async () => {
  await world.dispose()
})

const listed = (): string[] => [
  ...host.resumableSessions().map(({ sessionId }) => sessionId),
  ...host.unresumableSessions().map(({ sessionId }) => sessionId),
]

const forest = async (): Promise<string[]> =>
  (await forestOf(host)).nodes.rows.flatMap((row) =>
    row.node === 'a-conversation' ? [row.conversation] : [],
  )

/** A helper row below `parent`, as a give makes one, in the same agent's folder. */
function aHelperOf(parent: string, id: string, profileId = 'pm'): string {
  world.store.create({
    id,
    provider: 'claude',
    cwd: world.project,
    approvalMode: 'auto',
    profileId,
    parentSessionId: parent,
  })
  return id
}

/** The next provider resume waits until it is released. */
function holdTheNextResume() {
  const entered = deferred()
  const release = deferred()
  const resume = CapturingRuntime.prototype.resume
  const delayed = vi
    .spyOn(CapturingRuntime.prototype, 'resume')
    .mockImplementationOnce(async function (this: CapturingRuntime, ref, options) {
      entered.resolve()
      await release.promise
      return resume.call(this, ref, options)
    })
  return { entered, release, delayed }
}

describe('archiving a conversation', () => {
  it('stops it, keeps it, and takes it and its helpers out of the rail and Team', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const helper = aHelperOf(root, 'helper_1')
    expect(listed()).toEqual(expect.arrayContaining([root, helper]))
    expect(await forest()).toEqual(expect.arrayContaining([root, helper]))

    expect(await host.archiveConversation(root)).toEqual({
      done: true,
      conversations: [root, helper],
    })
    expect(listed()).not.toContain(root)
    expect(listed()).not.toContain(helper)
    expect(await forest()).not.toContain(root)
    expect(await forest()).not.toContain(helper)
    // Kept: its records are all there, and All conversations lists it, marked.
    expect(world.store.recordedOne(root)).not.toBeNull()
    const library = await host.listLibrary()
    expect(library.entries.find((entry) => entry.recordId === root)?.archivedAt).toEqual(
      expect.any(Number),
    )
    // The library's Archived filter is answered by the host, over every row it holds.
    const recordIds = async (archived: 'only' | 'left-out') =>
      (await host.listLibrary({ filters: { archived } })).entries.map((entry) => entry.recordId)
    expect(await recordIds('only')).toEqual(expect.arrayContaining([root, helper]))
    expect(await recordIds('left-out')).not.toContain(root)
    expect(await recordIds('left-out')).not.toContain(helper)

    expect(host.restoreConversation(root)).toEqual({ done: true, conversations: [root, helper] })
    expect(listed()).toEqual(expect.arrayContaining([root, helper]))
    const after = await host.listLibrary()
    expect(after.entries.find((entry) => entry.recordId === root)?.archivedAt).toBeUndefined()
    expect(await recordIds('only')).toEqual([])
    expect(await recordIds('left-out')).toEqual(expect.arrayContaining([root, helper]))
  })

  it('delivers the person’s message through the window and brings the conversation back', async () => {
    const root = await world.open(host, 'claude', 'pm')
    await host.archiveConversation(root)
    expect(listed()).not.toContain(root)

    const sent = await host.startAndSend(root, 'one more thing', world.window)
    expect(sent).toHaveProperty('sent.sessionId', root)
    await waitFor(
      () => world.turnsOf(root).some((event) => event.text === 'one more thing'),
      'the message in the restored provider session',
    )
    expect(listed()).toContain(root)
    expect(world.ledger(root)).toContainEqual({ type: 'reopened' })
  })

  it('brings back the conversation and its helper on the person’s explicit Reopen', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const helper = aHelperOf(root, 'helper_1')
    await host.archiveConversation(root)
    expect(listed()).not.toContain(root)

    expect((await host.reopenForAPerson(root, world.window, null)).sessionId).toBe(root)
    expect(listed()).toEqual(expect.arrayContaining([root, helper]))
    expect(world.ledger(root)).toContainEqual({
      type: 'reopened',
      broughtBack: 'Brought back from the archive: you opened it.',
    })
  })

  it('reopens with an ended wait in its history and keeps an Archive made during the start', async () => {
    let now = Date.now()
    host = world.buildHost(false, { now: () => now })
    const root = await world.open(host, 'claude', 'pm')
    const helper = aHelperOf(root, 'helper_1')
    const work = world.store.rootOf(root)!
    const at = now + 60_000
    const status = await agentToolsFor(host, root)
      .tools.find((tool) => tool.name === 'update_work')!
      .call({
        piece: work.label,
        status: 'Check the sample.',
        on: { time: new Date(at).toISOString() },
      })
    expect(status.structured).toMatchObject({ outcome: 'ok' })
    expect(await host.archiveConversation(root)).toMatchObject({ done: true })
    now = at
    const { entered, release, delayed } = holdTheNextResume()
    const reopening = host.reopenForAPerson(root, world.window, null)
    try {
      await entered.promise
      // The person's Reopen brings the tree back before its provider starts.
      expect(listed()).toContain(helper)
      expect(world.store.rootLines(work.piece).statusLine?.text).toBe(
        'The wait ended while archived.',
      )
      expect(await host.archiveConversation(helper)).toMatchObject({ done: true })
    } finally {
      release.resolve()
      delayed.mockRestore()
    }
    const reopened = await reopening
    expect(reopened.history.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: expect.objectContaining({
            type: 'work_status_set',
            line: 'The wait ended while archived.',
          }),
        }),
      ]),
    )
    expect(listed()).not.toContain(helper)
  })

  it('stays archived when a message’s start was waiting on its stop, and the message says why', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const { handle } = world.end.newest()
    let letItClose = (): void => {}
    const held = new Promise<void>((resolve) => (letItClose = resolve))
    const close = handle.close.bind(handle)
    Object.defineProperty(handle, 'close', {
      value: async (): Promise<void> => {
        await held
        await close()
      },
      configurable: true,
    })
    const closing = host.close(root, world.window)
    // On its way out: the message's start waits for the stop, then the archive begins.
    const sent = host.send(root, 'one more thing', world.window)
    const archiving = host.archiveConversation(root)
    letItClose()
    await closing

    expect(await archiving).toEqual({ done: true, conversations: [root] })
    // ⚑ Card 103 · the words were kept before the start the archive refused: one copy, for the next
    // message that starts it, and the send says why.
    expect(await sent).toEqual({
      kept: {
        messageId: expect.any(String),
        why: 'This conversation is being archived, so it was not started.',
      },
    })
    expect(
      world
        .ledger(root)
        .filter(
          (event) =>
            event.type === 'message_queued' &&
            (event as { text?: unknown }).text === 'one more thing',
        ),
    ).toHaveLength(1)
    expect(listed()).not.toContain(root)
    expect(world.launchesOf(root)).toHaveLength(1)
    expect(world.ledger(root).some((event) => event.type === 'reopened')).toBe(false)
  })

  it('restores a title saved from a second window while archive was stopping the provider', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const secondWindow = new RecordingSink('webContents:2')
    const { handle } = world.end.newest()
    let stopping = false
    const release = deferred()
    const close = handle.close.bind(handle)
    handle.close = async () => {
      stopping = true
      await release.promise
      await close()
    }
    const title = 'Fictional research notes'
    const archiving = executeRuntimeCommand(host, world.window, {
      kind: 'archiveConversation',
      sessionId: root,
    })
    try {
      await vi.waitFor(() => expect(stopping).toBe(true))
      expect(
        await executeRuntimeCommand(host, secondWindow, {
          kind: 'renameConversation',
          conversation: root,
          title,
        }),
      ).toMatchObject({ ok: true, conversation: root, title })
    } finally {
      release.resolve()
      await archiving
    }

    expect(await archiving).toEqual({ done: true, conversations: [root] })
    expect(listed()).not.toContain(root)
    expect(host.restoreConversation(root)).toEqual({ done: true, conversations: [root] })
    expect(listed().filter((id) => id === root)).toHaveLength(1)
    for (const sink of [world.window, secondWindow]) {
      expect(
        await executeRuntimeCommand(host, sink, {
          kind: 'readConversationIdentities',
          sessionIds: [root],
        }),
      ).toMatchObject([{ conversation: root, title }])
    }
  })

  it('refuses one that does not exist, and restoring one that is not archived', async () => {
    expect(await host.archiveConversation('nobody')).toMatchObject({ done: false })
    const root = await world.open(host, 'claude', 'pm')
    expect(host.restoreConversation(root)).toEqual({
      done: false,
      refusal: 'Neither this conversation nor any below it is archived.',
    })
  })
})

describe('deleting a conversation', () => {
  it("removes a deleted conversation from its agent's recorded count", async () => {
    const announce = vi.fn()
    host = world.buildHost(false, { announce })
    const conversation = await world.open(host, 'claude', 'pm')
    const recorded = async () =>
      (await host.agentIdentities()).use.find((use) => use.slug === 'pm')?.conversations
    expect(await recorded()).toBe(1)
    announce.mockClear()

    expect(await host.deleteConversation(conversation, ['records'], world.window)).toMatchObject({
      done: true,
      recordsKept: null,
    })
    expect(await recorded()).toBe(0)
    expect(announce).toHaveBeenCalledWith(expect.objectContaining({ what: 'conversations' }))
    expect(announce).toHaveBeenCalledWith(expect.objectContaining({ what: 'work' }))
  })

  /** A transcript and a memory note of `sessionId` in the pm agent's Claude folder. */
  function itsFiles(sessionId: string): { transcript: string; note: string; other: string } {
    const home = world.homeOf('claude', 'pm')
    const projects = join(home, 'projects', claudeProjectDirName(world.project))
    mkdirSync(join(projects, sessionId, 'tool-results'), { recursive: true })
    const transcript = join(projects, `${sessionId}.jsonl`)
    writeFileSync(
      transcript,
      `{"cwd":${JSON.stringify(world.project)},"sessionId":"${sessionId}"}\n`,
    )
    writeFileSync(join(projects, sessionId, 'tool-results', 'out.txt'), 'searched')
    const memory = join(home, 'memory')
    mkdirSync(memory, { recursive: true })
    const note = join(memory, 'its-note.md')
    writeFileSync(
      note,
      `---\nname: its-note\ndescription: what it learned\nmetadata:\n  originSessionId: ${sessionId}\n---\nbody\n`,
    )
    const other = join(memory, 'another.md')
    writeFileSync(other, '---\nname: another\nmetadata:\n  originSessionId: someone-else\n---\n')
    return { transcript, note, other }
  }

  it('lists what it would remove, and removes only what is ticked', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const helper = aHelperOf(root, 'helper_1')
    await host.archiveConversation(root)
    const providerId = world.store.recordedOne(root)?.providerSessionId ?? ''
    expect(providerId).not.toBe('')
    const files = itsFiles(providerId)

    const verdict = host.deleteVerdict(root)
    if (!verdict.ok) throw new Error(verdict.refusal)
    expect(verdict.helpers.map(({ conversation }) => conversation)).toEqual([helper])
    const ids = verdict.parts.map(({ id }) => id)
    expect(ids).toEqual(['records', `files:${root}`, `note:${files.note}`])
    expect(verdict.parts[1]?.paths).toEqual(
      expect.arrayContaining([files.transcript, join(files.transcript.replace(/\.jsonl$/, ''))]),
    )
    expect(verdict.cannot.join(' ')).toContain('recovery copies')

    // The note left unticked stays; everything ticked goes.
    const done = await host.deleteConversation(root, ['records', `files:${root}`], world.window)
    expect(done).toEqual({
      done: true,
      removed: [`files:${root}`, 'records'],
      left: [],
      recordsKept: null,
    })
    expect(world.store.recordedOne(root)).toBeNull()
    expect(world.store.recordedOne(helper)).toBeNull()
    const library = await host.listLibrary()
    expect(library.entries.some((entry) => entry.recordId === root)).toBe(false)
    expect(existsSync(files.transcript)).toBe(false)
    expect(existsSync(files.note)).toBe(true)
    expect(readFileSync(files.other, 'utf8')).toContain('someone-else')
  })

  it('keeps the records when a provider start outlasts the shutdown bound during delete', async () => {
    host = world.buildHost(false, { closeDrainTimeoutMs: 10 })
    const root = await world.open(host, 'claude', 'pm')
    await host.close(root, world.window)
    const files = itsFiles(world.store.recordedOne(root)!.providerSessionId!)
    const entered = deferred()
    const release = deferred()
    const delayed = vi
      .spyOn(CapturingRuntime.prototype, 'resume')
      .mockImplementationOnce(async () => {
        entered.resolve()
        await release.promise
        throw new Error('the held launch ended')
      })
    const sent = host.startAndSend(root, 'still waiting', world.window)
    try {
      await entered.promise
      const deleting = host.deleteConversation(root, ['records', `files:${root}`], world.window)
      let closed = false
      const closing = host.closeAll().then(() => {
        closed = true
      })
      await waitFor(() => closed, 'shutdown while the provider still owns its launch')
      await closing
      expect(await deleting).toMatchObject({
        done: false,
        refusal: expect.stringContaining('nothing was deleted'),
      })
      expect(world.store.recordedOne(root)).not.toBeNull()
      expect(existsSync(files.transcript)).toBe(true)
    } finally {
      release.resolve()
      await sent
      delayed.mockRestore()
    }
    expect(world.store.recordedOne(root)).not.toBeNull()
    expect(existsSync(files.transcript)).toBe(true)
  })

  it.each([false, true])(
    'removes a Recent row with a provider turn in flight: %s',
    async (working) => {
      const kept = await world.open(host, 'claude', 'pm')
      const release = deferred()
      const eventsFinished = deferred()
      let heldReply = false
      const start = CapturingRuntime.prototype.start
      const provider = vi
        .spyOn(CapturingRuntime.prototype, 'start')
        .mockImplementationOnce(async function (this: CapturingRuntime, options) {
          const handle = await start.call(this, options)
          if (!working) return handle
          const events = handle.events.bind(handle)
          handle.events = async function* () {
            try {
              for await (const event of events()) {
                if (event.type === 'assistant_message') {
                  heldReply = true
                  await release.promise
                }
                yield event
              }
            } finally {
              eventsFinished.resolve()
            }
          }
          return handle
        })
      try {
        const target = await world.open(host, 'claude', 'pm', { approvalMode: 'ask' })
        const recent = () => host.listRecentConversations().map(({ sessionId }) => sessionId)
        expect(recent()).toEqual(expect.arrayContaining([target, kept]))

        if (working) {
          await host.send(target, 'fictional streamed answer', world.window)
          await waitFor(() => heldReply, 'the final reply buffered behind the streamed deltas')
          expect(world.window.messages).toContainEqual(
            expect.objectContaining({
              sessionId: target,
              event: expect.objectContaining({ type: 'assistant_delta' }),
            }),
          )
        }

        expect(
          await executeRuntimeCommand(host, world.window, {
            kind: 'deleteConversation',
            sessionId: target,
            parts: ['records'],
          }),
        ).toMatchObject({ done: true, removed: ['records'] })
        if (working) {
          release.resolve()
          await eventsFinished.promise
          expect(world.window.messages).not.toContainEqual(
            expect.objectContaining({
              sessionId: target,
              event: expect.objectContaining({ type: 'assistant_message' }),
            }),
          )
        }
        expect(recent()).not.toContain(target)
        expect(recent().filter((id) => id === kept)).toHaveLength(1)
        expect(listed()).not.toContain(target)
      } finally {
        release.resolve()
        provider.mockRestore()
      }
    },
  )

  it('keeps its provider transcript when the person deletes only the records', async () => {
    const root = await world.open(host, 'claude', 'pm')
    await host.archiveConversation(root)
    const files = itsFiles(world.store.recordedOne(root)?.providerSessionId ?? '')
    const before = readFileSync(files.transcript)
    expect(await host.deleteConversation(root, ['records'], world.window)).toMatchObject({
      done: true,
      removed: ['records'],
    })
    expect(world.store.recordedOne(root)).toBeNull()
    expect(readFileSync(files.transcript).equals(before)).toBe(true)
  })

  it('refuses a helper on its own, and not a tree whose helper was written to from outside', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const helper = aHelperOf(root, 'helper_1')
    expect(host.deleteVerdict(helper)).toMatchObject({
      ok: false,
      refusal: expect.stringContaining('so it is deleted only with'),
    })
    const outside = await world.open(host, 'claude', 'pm')
    world.store.append(
      helper,
      0,
      { type: 'user_turn', text: 'hi', relayedFrom: outside },
      Date.now(),
    )
    expect(host.deleteVerdict(root)).toMatchObject({ ok: true })
  })

  it('refuses a helper two levels down in the words naming the top, asking each ancestor for its parent once', async () => {
    for (const [slug, displayName] of [
      ['fictional-lead', 'Fictional Lead'],
      ['fictional-middle', 'Fictional Middle'],
      ['fictional-leaf', 'Fictional Leaf'],
    ] as const) {
      world.store.createAgentIdentity({ slug, provider: 'claude' }, null)
      world.store.setAgentDisplayName(slug, displayName)
    }
    const root = await world.open(host, 'claude', 'fictional-lead')
    const middle = aHelperOf(root, 'helper_1', 'fictional-middle')
    const leaf = aHelperOf(middle, 'helper_2', 'fictional-leaf')
    const names = host as unknown as { whatToCallTheConversation(id: string): string }
    const [rootName, leafName] = [
      names.whatToCallTheConversation(root),
      names.whatToCallTheConversation(leaf),
    ]
    expect(new Set([rootName, names.whatToCallTheConversation(middle), leafName]).size).toBe(3)
    const asked = vi.spyOn(world.store, 'parentOf')
    const named = vi.spyOn(host, 'whatToCallTheConversation')
    expect(host.deleteVerdict(leaf)).toEqual({
      ok: false,
      refusal:
        `${leafName} was started as a helper, so it is deleted only with ${rootName}, the ` +
        `conversation at the top of its tree: delete ${rootName}, or archive this one.`,
    })
    const askedAbout = asked.mock.calls.map(([id]) => id)
    for (const id of [leaf, middle, root])
      expect(askedAbout.filter((one) => one === id)).toHaveLength(1)
    expect(named.mock.calls.filter(([id]) => id === root)).toHaveLength(1)
  })

  function routeAQuestion(asker: string, root: string): void {
    const at = Date.now()
    const next = world.store.events(asker).length
    world.store.append(
      asker,
      next,
      {
        type: 'question_asked',
        requestId: 'req_1',
        prompt: 'Which one?',
        questions: [{ id: 'answer', prompt: 'Which one?', options: [] }],
      },
      at,
    )
    world.store.append(
      asker,
      next + 1,
      { type: 'request_routed', requestId: 'req_1', to: 'an-agent', parent: root },
      at,
    )
  }

  it.each([
    ['question ending', "INSERT ON events WHEN NEW.type = 'question_recipient_ended'"],
    ['recipient deletion', 'DELETE ON provider_session'],
  ])('keeps the recipient and the open question if the %s cannot be written', async (_, write) => {
    const root = await world.open(host, 'claude', 'pm')
    const asker = await world.open(host, 'claude', 'pm')
    await host.close(asker, world.window)
    routeAQuestion(asker, root)
    const verdict = host.deleteVerdict(root)
    if (!verdict.ok) throw new Error(verdict.refusal)
    expect(verdict.ends.filter((line) => line.endsWith('ends unanswered.'))).toHaveLength(1)
    expect(verdict.ends.join(' ')).toContain('stopped first if the records or its transcript')

    const ending = {
      type: 'question_recipient_ended',
      requestId: 'req_1',
      recipient: root,
    }
    world.db.exec(`CREATE TRIGGER fictional_question_ending_fault BEFORE ${write}
      BEGIN SELECT RAISE(ABORT, 'fictional question ending fault'); END`)
    const failed = await host.deleteConversation(root, ['records'], world.window)
    world.db.exec('DROP TRIGGER fictional_question_ending_fault')

    expect(failed).toMatchObject({ done: true, removed: [], recordsKept: expect.any(String) })
    expect(world.store.recordedOne(root)).not.toBeNull()
    expect(world.ledger(asker)).not.toContainEqual(ending)

    expect(await host.deleteConversation(root, ['records'], world.window)).toMatchObject({
      done: true,
      removed: ['records'],
      recordsKept: null,
    })
    expect(world.store.recordedOne(root)).toBeNull()
    expect(world.ledger(asker).filter((row) => row.type === ending.type)).toEqual([ending])
  })

  it('commits the ending with the deletion when the asker is reopening', async () => {
    const root = await world.open(host, 'claude', 'pm')
    const asker = await world.open(host, 'claude', 'pm')
    await host.close(root, world.window)
    await host.close(asker, world.window)
    routeAQuestion(asker, root)

    const { entered, release, delayed } = holdTheNextResume()
    const publish = vi.fn()
    const unsubscribe = world.store.onCommitted((change) => {
      if (!change.resync && change.whole.get(root) === 'deleted') {
        publish(change.rows.filter((row) => row.session === asker).map((row) => row.rowType))
      }
    })
    const reopening = host.reopenForAPerson(asker, world.window, null)
    try {
      await entered.promise
      const deleting = host.deleteConversation(root, ['records'], world.window)
      await Promise.race([deleting, new Promise<void>((resolve) => setImmediate(resolve))])
      expect(world.store.recordedOne(root)).not.toBeNull()
      expect(world.countOf(asker, 'question_recipient_ended')).toBe(0)

      release.resolve()
      expect((await reopening).sessionId).toBe(asker)
      expect(await deleting).toMatchObject({ removed: ['records'], recordsKept: null })
      expect(publish.mock.calls).toEqual([[['question_recipient_ended']]])
      expect(world.countOf(asker, 'question_recipient_ended')).toBe(1)
      expect(world.window.events()).toContainEqual({
        type: 'question_recipient_ended',
        requestId: 'req_1',
        recipient: root,
      })
    } finally {
      release.resolve()
      await reopening.catch(() => undefined)
      unsubscribe()
      delayed.mockRestore()
    }
  })

  it('refuses a list that changed since it was read, and an empty one', async () => {
    const root = await world.open(host, 'claude', 'pm')
    expect(await host.deleteConversation(root, ['note:/nowhere.md'], world.window)).toMatchObject({
      done: false,
      refusal: expect.stringContaining('read it again'),
    })
    expect(await host.deleteConversation(root, [], world.window)).toMatchObject({ done: false })
    expect(world.store.recordedOne(root)).not.toBeNull()
  })
})
