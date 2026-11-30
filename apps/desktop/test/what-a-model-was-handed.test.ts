import { givenAgentFixture } from './lib/given-agent-fixture'

import type { TranscriptEvent } from '../src/shared/conversation-events'
import type { UserTurnEvent } from '../src/shared/human-answer-contracts'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import { conversationBlock } from '../src/main/runtime/instructions'
import { oneMessageAsTheModelGotIt } from '../src/main/runtime/what-this-agent-was-given'
import { WHAT_CHANGED_HEADER } from '../src/main/runtime/codex-lead'
import type { TurnAsSent } from '../src/shared/turn-as-sent'
import { withoutWhatThisAppAdds } from './lib/what-this-app-adds'
import { RecordingSink } from './lib/host-fixture'
import { waitFor } from './helpers/test-timing'

const here = dirname(fileURLToPath(import.meta.url))

describe('what an agent was given', () => {
  const fixture = givenAgentFixture()
  const { buildHost, homeOf, open, ledger, turnsOf, launchesOf } = fixture
  let store: ReturnType<typeof givenAgentFixture>['store']
  let window: ReturnType<typeof givenAgentFixture>['window']
  let runtimes: ReturnType<typeof givenAgentFixture>['runtimes']

  beforeEach(() => {
    store = fixture.store
    window = fixture.window
    runtimes = fixture.runtimes
  })

  // One message as the model got it.

  /** The ledger place of each message the conversation handed over, oldest first. */
  const messagesAt = (sessionId: string): number[] =>
    store
      .events(sessionId)
      .filter((entry) => entry.event.type === 'user_turn')
      .map((entry) => entry.ordinal)

  /** The answer when the provider's file is gone and the app kept no copy of it. */
  const R1_GONE = {
    found: false,
    why: 'The provider’s own record of this message is gone, and the app kept no copy of it.',
  }

  it('a Claude message as the model got it: BroBot’s instructions, files and this conversation in the system prompt, then the message as handed over', async () => {
    const host = buildHost()
    const lead = await open(host, 'claude', 'lead', true)
    await host.send(lead, 'please plan the next release', window)
    await waitFor(() => turnsOf(lead).length > 0, 'the turn')
    const [at] = messagesAt(lead)
    if (at === undefined) throw new Error('no message was recorded')
    const got = await host.whatTheModelGot(lead, at)

    expect(got).toMatchObject({
      sessionId: lead,
      provider: 'claude',
      ordinal: at,
      words: ['please plan the next release'],
      firstOfItsLaunch: true,
      providersRecord: R1_GONE,
      providerKeptTheSameText: null,
    })
    expect(got.launch?.recorded).toBe(true)
    // Everything BroBot appends sits in the system prompt, in front of the message.
    const wheres = got.parts.map((one) => one.where)
    expect(wheres.at(-1)).toBe('this-message')
    expect(wheres.slice(0, -1).every((one) => one === 'system-prompt')).toBe(true)
    const [profile] = got.parts
    expect(profile).toMatchObject({ kind: 'profile-instructions', origin: 'brobot', why: null })
    expect(profile?.text).toContain('## How you work')
    expect(got.parts.some((one) => one.kind === 'workspace-instructions')).toBe(false)
    const given = launchesOf(lead)[0]?.given
    const conversation = got.parts.find((one) => one.kind === 'this-conversation')
    expect(conversation?.text).toBe(conversationBlock(given?.thisConversation?.text ?? ''))
    // The message exactly as handed over — every frame line, then the words.
    const message = got.parts.at(-1)
    const sent = turnsOf(lead)[0]?.sent
    expect(message).toMatchObject({ kind: 'the-message', origin: 'a-person', text: sent })
    expect(message?.size?.characters).toBe(sent?.length)

    // The next message is not the first of its launch; any later row answers for the message
    // handed over at or before it.
    await host.send(lead, 'and the one after it', window)
    await waitFor(() => turnsOf(lead).length > 1, 'the second turn')
    const second = messagesAt(lead)[1]
    if (second === undefined) throw new Error('no second message was recorded')
    expect((await host.whatTheModelGot(lead, second)).firstOfItsLaunch).toBe(false)
    const last = store.events(lead).at(-1)?.ordinal ?? second
    expect((await host.whatTheModelGot(lead, last)).ordinal).toBe(second)
  })

  it('joined with the provider’s own record: the turn as Claude Code kept it, read from a recorded transcript', async () => {
    // The words the recorded transcript's probe sent, so it holds this turn.
    const first = 'W4157-PERSON Please plan the next release.'
    const host = buildHost()
    const lead = await open(host, 'claude', 'lead')
    await host.send(lead, first, window)
    await waitFor(() => ledger(lead).some((event) => event.type === 'turn'), 'the turn to end')
    // The probe's transcript, as this conversation's own record, in its own provider home.
    const recorded = readFileSync(
      join(here, 'fixtures', 'turn-as-sent', 'claude-transcript.jsonl'),
      'utf8',
    )
    const theirs = /"sessionId":"([^"]+)"/.exec(recorded)?.[1] ?? '\u0000'
    // The probe's turn was recorded before this app added a block at a turn's end: the record
    // is given the block this turn carried, as Claude Code would have kept it.
    const handed =
      ledger(lead).flatMap((event) => (event.type === 'user_turn' ? [event.sent ?? ''] : []))[0] ??
      ''
    const asRecorded = JSON.stringify(withoutWhatThisAppAdds(handed)).slice(1, -1)
    expect(recorded).toContain(asRecorded)
    const withItsBlock = recorded.split(asRecorded).join(JSON.stringify(handed).slice(1, -1))
    const nativeFile = join(homeOf('claude', 'lead'), 'projects', 'p', 'transcript.jsonl')
    fixture.nativeFile = nativeFile
    mkdirSync(dirname(nativeFile), { recursive: true })
    writeFileSync(
      nativeFile,
      withItsBlock.split(theirs).join(store.find(lead)?.ref.sessionId ?? ''),
    )
    const [at] = messagesAt(lead)
    if (at === undefined) throw new Error('no message was recorded')

    const got = await host.whatTheModelGot(lead, at)
    const record = got.providersRecord
    if (!record.found) throw new Error(`no provider turn found: ${record.why}`)
    expect(withoutWhatThisAppAdds(record.message).endsWith(first)).toBe(true)
    // What Claude Code added beside the message, in the order the model got it.
    expect(record.parts.some((one) => one.author === 'the-provider')).toBe(true)
    expect(record.parts.some((one) => one.author === 'the-message')).toBe(true)
    // The provider kept exactly the text BroBot kept as handed over, and the answer says so.
    expect(got.parts.at(-1)?.text).toBe(turnsOf(lead)[0]?.sent)
    expect(got.providerKeptTheSameText).toBe(true)
    // Asked at the reply's place, the read answers for the message and reads its provider record.
    const reply = store.events(lead).find((entry) => entry.event.type === 'turn')?.ordinal
    if (reply === undefined) throw new Error('no turn row was recorded')
    const atTheReply = await host.whatTheModelGot(lead, reply)
    expect(atTheReply.ordinal).toBe(at)
    expect(atTheReply.providersRecord.found && atTheReply.providersRecord.message).toBe(
      record.message,
    )
  })

  it('whether the provider kept the same text as BroBot handed over: yes, no, or not known', () => {
    const sent = 'Sent by a person, typed into this app.\n\nhello'
    const event: UserTurnEvent = { type: 'user_turn', text: 'hello', sent }
    const kept = (message: string): TurnAsSent => ({
      found: true,
      provider: 'claude',
      version: null,
      whole: true,
      message,
      parts: [],
      standing: [],
      leavesOut: ['the-system-prompt', 'after-its-first-answer'],
      records: [],
    })
    const sameText = (providersRecord: TurnAsSent, of: UserTurnEvent = event): boolean | null =>
      oneMessageAsTheModelGotIt({
        sessionId: 'sess_x',
        provider: 'claude',
        message: { ordinal: 3, at: 1, event: of },
        launch: null,
        firstOfItsLaunch: null,
        earlierInThisLaunch: () => [],
        leadsInThisThread: null,
        providersRecord,
      }).providerKeptTheSameText
    expect(sameText(kept(sent))).toBe(true)
    expect(sameText(kept(`${sent}.`))).toBe(false)
    expect(sameText({ found: false, why: 'The provider’s own record is gone.' })).toBeNull()
    // Not known: no text kept, or a message that carried a file.
    expect(sameText(kept(sent), { type: 'user_turn', text: 'hello' })).toBeNull()
    expect(
      sameText(kept(sent), {
        ...event,
        attachments: [{ path: '/scratch/a.png', kind: 'file', outsideCwd: true }],
      }),
    ).toBeNull()
  })

  it('Codex: its files in the first message, and this conversation’s lead split off the message it rode', async () => {
    const host = buildHost()
    const lead = await open(host, 'codex', 'lead')
    await host.send(lead, 'please plan the next release', window)
    await waitFor(() => turnsOf(lead).length > 0, 'the turn')
    const [first] = messagesAt(lead)
    if (first === undefined) throw new Error('no message was recorded')
    const got = await host.whatTheModelGot(lead, first)
    const block = conversationBlock(launchesOf(lead)[0]?.given?.thisConversation?.text ?? '')

    expect(got.parts[0]).toMatchObject({ where: 'first-message', kind: 'profile-instructions' })
    expect(got.parts[0]?.text).toContain('## How you work')
    const [lead1, message1] = got.parts.slice(-2)
    expect(lead1).toMatchObject({ where: 'this-message', kind: 'this-conversation', text: block })
    expect(message1).toMatchObject({ where: 'this-message', kind: 'the-message' })
    // Split exactly: the lead, a blank line, the message — the whole text handed over.
    expect(`${lead1?.text ?? ''}\n\n${message1?.text ?? ''}`).toBe(turnsOf(lead)[0]?.sent)

    await host.send(lead, 'and the one after it', window)
    await waitFor(() => turnsOf(lead).length > 1, 'the second turn')
    const second = messagesAt(lead)[1]
    if (second === undefined) throw new Error('no second message was recorded')
    const next = await host.whatTheModelGot(lead, second)
    // Past the first message, the lead is named where it rode: in front of the launch's first.
    expect(next.parts.find((one) => one.kind === 'this-conversation')).toMatchObject({
      where: 'first-message',
      text: block,
    })
    expect(next.parts.at(-1)?.text).toBe(turnsOf(lead)[1]?.sent)

    // A compaction owes the lead again: it rides the next message, and the one after names it
    // where it last rode — an earlier message of this launch, not its first.
    const handle = runtimes.at(-1)?.issued.at(-1)
    if (handle === undefined) throw new Error('no handle was issued')
    handle.simulateCompaction()
    await waitFor(() => ledger(lead).some((event) => event.type === 'compaction'), 'the compaction')
    await host.send(lead, 'after the compaction', window)
    await waitFor(() => turnsOf(lead).length > 2, 'the third turn')
    const third = messagesAt(lead)[2]
    if (third === undefined) throw new Error('no third message was recorded')
    expect(
      (await host.whatTheModelGot(lead, third)).parts.find(
        (one) => one.kind === 'this-conversation',
      ),
    ).toMatchObject({ where: 'this-message', text: block })
    await host.send(lead, 'and one more', window)
    await waitFor(() => turnsOf(lead).length > 3, 'the fourth turn')
    const fourth = messagesAt(lead)[3]
    if (fourth === undefined) throw new Error('no fourth message was recorded')
    expect(
      (await host.whatTheModelGot(lead, fourth)).parts.find(
        (one) => one.kind === 'this-conversation',
      ),
    ).toMatchObject({ where: 'an-earlier-message', text: block })
  })

  it('a message names the launch it was handed over in: across a close and a reopen, the thread holds the first lead and the reopen sends only what changed', async () => {
    const host = buildHost()
    const lead = await open(host, 'codex', 'lead')
    await host.send(lead, 'in the first life', window)
    await waitFor(() => turnsOf(lead).length > 0, 'the first turn')
    await host.close(lead, window)
    await host.resumeSession(lead, window)
    await host.send(lead, 'in the second life', window)
    await waitFor(() => turnsOf(lead).length > 1, 'the second turn')

    const launches = store
      .events(lead)
      .filter((entry) => entry.event.type === 'launched')
      .map((entry) => entry.ordinal)
    expect(launches).toHaveLength(2)
    const [inTheFirst, inTheSecond] = messagesAt(lead)
    if (inTheFirst === undefined || inTheSecond === undefined) throw new Error('no messages')
    const first = await host.whatTheModelGot(lead, inTheFirst)
    const second = await host.whatTheModelGot(lead, inTheSecond)
    expect(first.launch?.ordinal).toBe(launches[0])
    expect(second.launch?.ordinal).toBe(launches[1])
    expect([first.firstOfItsLaunch, second.firstOfItsLaunch]).toEqual([true, true])
    const about = (got: typeof first) => got.parts.filter((one) => one.kind === 'this-conversation')
    expect(about(first)).toMatchObject([
      {
        where: 'this-message',
        title: 'What is true of this conversation, in front of this message',
      },
    ])
    // **the thread already holds the first life's lead**: the second message shows it where
    // it rode, and — when the reopen's text changed — the sections it sent again, in front of itself.
    const whole = about(first)[0]?.text
    const secondRow = store.events(lead).find((entry) => entry.ordinal === inTheSecond)?.event
    const sentAgain = secondRow?.type === 'user_turn' ? secondRow.lead : undefined
    expect(about(second)[0]).toMatchObject({
      where: 'an-earlier-message',
      title: 'What is true of this conversation, in front of a message of an earlier launch',
      text: whole,
    })
    if (sentAgain === undefined) expect(about(second)).toHaveLength(1)
    else {
      expect(sentAgain.is).toBe('what-changed')
      expect(about(second)[1]).toMatchObject({
        where: 'this-message',
        title: 'What changed in it since, in front of this message',
      })
      expect(about(second)[1]?.text?.startsWith(`${WHAT_CHANGED_HEADER}\n\n`)).toBe(true)
    }
  })

  it('the store’s newest row of a type, before a place: a launch, a message, a tool list', async () => {
    const host = buildHost()
    const lead = await open(host, 'claude', 'lead')
    await host.send(lead, 'one', window)
    await waitFor(() => turnsOf(lead).length > 0, 'the first turn')
    await host.send(lead, 'two', window)
    await waitFor(() => turnsOf(lead).length > 1, 'the second turn')
    const handle = runtimes.at(-1)?.issued.at(-1)
    if (handle === undefined) throw new Error('no handle was issued')
    handle.simulateToolInventory()
    handle.simulateToolInventory()
    const ofType = (type: TranscriptEvent['type']): number[] =>
      store
        .events(lead)
        .filter((entry) => entry.event.type === type)
        .map((entry) => entry.ordinal)
    await waitFor(() => ofType('tool_inventory').length > 1, 'the tool lists')

    for (const type of ['user_turn', 'tool_inventory'] as const) {
      const [older, newer] = ofType(type).slice(-2)
      expect(store.newestOfType?.(lead, type)?.ordinal, type).toBe(newer)
      expect(store.newestOfType?.(lead, type, newer)?.ordinal, type).toBe(older)
    }
    const [launched] = ofType('launched')
    expect(store.newestOfType?.(lead, 'launched')?.ordinal).toBe(launched)
    expect(store.newestOfType?.(lead, 'launched', launched)).toBeNull()
  })

  it('a launch that kept no record says so for each part it cannot give', async () => {
    // A launch with no instruction reader keeps no record, as older launches did.
    const bare = buildHost(false)
    const elder = await open(bare, 'claude', 'elder')
    await bare.send(elder, 'an older message', window)
    await waitFor(() => turnsOf(elder).length > 0, 'the turn')
    const [at] = messagesAt(elder)
    if (at === undefined) throw new Error('no message was recorded')
    const got = await bare.whatTheModelGot(elder, at)
    expect(got.launch?.recorded).toBe(false)
    const unrecorded =
      'This message’s launch kept no record of what it gave: it was made before this app kept one, or keeping it failed.'
    expect(got.parts.slice(0, 2)).toMatchObject([
      { kind: 'profile-instructions', text: null, size: null, why: unrecorded },
      { kind: 'this-conversation', text: null, size: null, why: unrecorded },
    ])
    expect(got.parts.at(-1)?.text).toBe(turnsOf(elder)[0]?.sent)
  })

  it('both reads are a person’s doors: refused on a channel with no person behind it, answered on a window', async () => {
    const host = buildHost()
    const lead = await open(host, 'claude', 'lead')
    await host.send(lead, 'please plan the next release', window)
    await waitFor(() => turnsOf(lead).length > 0, 'the turn')
    const [at] = messagesAt(lead)
    if (at === undefined) throw new Error('no message was recorded')
    const asks = [
      { kind: 'whatTheModelGot', sessionId: lead, ordinal: at },
      { kind: 'whatThisAgentWasGiven', sessionId: lead },
    ]
    for (const ask of asks) {
      await expect(
        executeRuntimeCommand(host, new RecordingSink('owner:nobody', false), ask),
        ask.kind,
      ).rejects.toThrow(/unless a person is asking/)
      await expect(executeRuntimeCommand(host, window, ask), ask.kind).resolves.toMatchObject({
        sessionId: lead,
      })
    }
  })

  it('refused, in plain words: a conversation not held, a place with no row, and a place before any message', async () => {
    const host = buildHost()
    await expect(host.whatTheModelGot('sess_nobody', 0)).rejects.toThrow(/no record/)
    await expect(host.whatThisAgentWasGiven('sess_nobody')).rejects.toThrow(/no record/)
    const lead = await open(host, 'claude', 'lead')
    await expect(host.whatTheModelGot(lead, 999_999)).rejects.toThrow(
      'There is no row at that place in this conversation’s record.',
    )
    const firstRow = store.events(lead)[0]?.ordinal ?? 0
    await expect(host.whatTheModelGot(lead, firstRow)).rejects.toThrow(
      'No message was handed to the model at or before that place.',
    )
  })
})
