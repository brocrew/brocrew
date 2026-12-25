import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  A_RESTART_LEFT_THE_MESSAGE_WAITING,
  A_STOP_CUT_THE_MESSAGE_GOING_OUT,
  THE_MESSAGE_WENT_TO_ITS_REPLACEMENT,
} from '../src/main/restart-disposition'
import { agentToolsFor } from '../src/main/runtime/agent-tools'
import { executeRuntimeCommand } from '../src/main/runtime/ipc'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { createHeldMessages } from '../src/renderer/src/lib/held-messages'
import { outgoingCard, outgoingStateWord } from '../src/renderer/src/lib/outgoing-card'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import {
  HELD_MESSAGES_PER_READ,
  type HeldMessage,
  type HeldMessageFate,
} from '../src/shared/held-messages'
import type { RuntimeChangeMessage } from '../src/shared/runtime-ipc'
import { aServiceWorld, type AServiceWorld } from './helpers/a-service-world'
import { deferred } from './helpers/quit-open-list-cases'
import { waitFor } from './lib/f093-host'

/** The sender's row of a held message says what the receiver's own rows say became of it. */

describe('what the receiver’s rows say', () => {
  let world: AServiceWorld
  let host: RuntimeHost
  let announced: RuntimeChangeMessage['what'][]
  let sender: string
  let target: string

  beforeEach(async () => {
    world = aServiceWorld()
    world.anAgent('held-sender', 'normal')
    world.anAgent('held-target', 'normal')
    announced = []
    host = world.aHost({ announce: (message) => announced.push(message.what) })
    sender = await world.aPersonOpens(host, 'held-sender')
    target = await world.aPersonOpens(host, 'held-target')
    await host.setApprovalMode(target, 'auto', world.window)
  })
  afterEach(async () => {
    world.turnsWait = null
    await world.cleanUp()
  })

  const ask = (...messages: HeldMessage[]) =>
    executeRuntimeCommand(host, world.window, { kind: 'whatBecameOfHeldMessages', messages })
  const hold = async (text: string): Promise<HeldMessage> => {
    const tool = agentToolsFor(host, sender).tools.find((one) => one.name === 'message_agent')!
    const said = await tool.call({ agent: target, text })
    expect(said.structured?.['delivery']).toBe('queued')
    const row = world
      .ledger(sender)
      .filter((one) => one.type === 'message_sent' && one.text === text)
      .at(-1)
    if (row?.type !== 'message_sent' || row.messageId === undefined) throw new Error('no held row')
    return { to: row.to, messageId: row.messageId }
  }

  it('says waiting, then sent for the one that went and not sent for the one taken back', async () => {
    const turn = deferred()
    world.turnsWait = turn.promise
    await host.send(target, 'Hold this turn open.', world.window)
    const goes = await hold('Count the spoons.')
    const taken = await hold('Count the forks.')
    expect(await ask(goes, taken)).toEqual(['waiting', 'waiting'])

    announced = []
    await host.cancelQueuedMessage(target, taken.messageId, world.window)
    await waitFor(() => announced.includes('persons'), 'the window to hear of the one taken back')
    expect(await ask(goes, taken)).toEqual(['waiting', { state: 'not-sent', reason: 'cancelled' }])

    announced = []
    turn.resolve()
    await waitFor(
      () => world.store.whatBecameOfAMessage(target, goes.messageId) === 'sent',
      'the held message to go out',
    )
    await waitFor(() => announced.includes('persons'), 'the window to hear that it went out')
    expect(await ask(goes, taken)).toEqual(['sent', { state: 'not-sent', reason: 'cancelled' }])
  })

  it.each<[HeldMessageFate, readonly object[]]>([
    ['waiting', [{ type: 'message_queued' }]],
    ['sent', [{ type: 'message_queued' }, { type: 'message_unqueued', reason: 'sent' }]],
    [
      { state: 'not-sent', reason: A_RESTART_LEFT_THE_MESSAGE_WAITING },
      [
        { type: 'message_queued' },
        {
          type: 'message_unqueued',
          reason: 'abandoned',
          detail: A_RESTART_LEFT_THE_MESSAGE_WAITING,
        },
      ],
    ],
    ['not-sent', [{ type: 'message_queued' }, { type: 'message_unqueued', reason: 'abandoned' }]],
    ['maybe-sent', [{ type: 'message_queued' }, { type: 'message_unqueued', reason: 'handover' }]],
    [
      'maybe-sent',
      [
        { type: 'message_queued' },
        { type: 'message_unqueued', reason: 'abandoned', detail: A_STOP_CUT_THE_MESSAGE_GOING_OUT },
      ],
    ],
    [
      'maybe-sent',
      [
        { type: 'message_queued' },
        {
          type: 'message_unqueued',
          reason: 'abandoned',
          detail: THE_MESSAGE_WENT_TO_ITS_REPLACEMENT,
        },
      ],
    ],
    ['not-found', []],
  ])('reads %s from its rows', async (fate, rows) => {
    for (const row of rows)
      world.store.append(
        target,
        world.store.nextOrdinal(target),
        { text: 'Count the spoons.', ...row, messageId: 'msg_kept' } as TranscriptEvent,
        world.clock++,
      )
    expect(await ask({ to: target, messageId: 'msg_kept' })).toEqual([fate])
    expect(await ask({ to: 'sess_gone', messageId: 'msg_kept' })).toEqual(['not-found'])
  })
})

describe('what the window asks', () => {
  const message = (n: number): HeldMessage => ({ to: 'sess_b', messageId: `msg_${n}` })
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('asks for every row on screen in one read, and never again about one that ended', async () => {
    const answers = new Map<string, HeldMessageFate>()
    const read = vi.fn(async (asked: readonly HeldMessage[]) =>
      asked.map((one) => answers.get(one.messageId) ?? 'waiting'),
    )
    const held = createHeldMessages(read)
    held.mayHaveMoved()
    await settle()
    expect(read).not.toHaveBeenCalled()

    const stops = [1, 2, 3].map((n) => held.follow(message(n)))
    expect(held.fateOf('msg_1')).toBeUndefined()
    await settle()
    expect(read.mock.calls.at(0)?.[0]).toEqual([message(1), message(2), message(3)])
    expect(held.fateOf('msg_1')).toBe('waiting')

    answers.set('msg_1', 'sent')
    const cancelled = { state: 'not-sent', reason: 'cancelled' } as const
    answers.set('msg_2', cancelled)
    held.mayHaveMoved()
    await settle()
    expect([1, 2, 3].map((n) => held.fateOf(`msg_${n}`))).toEqual(['sent', cancelled, 'waiting'])

    read.mockClear()
    held.mayHaveMoved()
    await settle()
    expect(read.mock.calls).toEqual([[[message(3)]]])

    // Off screen, nothing is asked; back on it, one that ended is known already.
    for (const stop of stops) stop()
    read.mockClear()
    held.mayHaveMoved()
    held.follow(message(1))
    await settle()
    expect(read).not.toHaveBeenCalled()
    expect(held.fateOf('msg_1')).toBe('sent')
  })

  it('keeps what it knew when a read fails, and asks for many in parts', async () => {
    let fails = false
    const read = vi.fn(async (asked: readonly HeldMessage[]) => {
      if (fails) throw new Error('Connection lost.')
      return asked.map(() => 'waiting' as const)
    })
    const held = createHeldMessages(read)
    for (let n = 0; n <= HELD_MESSAGES_PER_READ; n += 1) held.follow(message(n))
    await settle()
    expect(read.mock.calls.slice(0, 2).map(([asked]) => asked.length)).toEqual([
      HELD_MESSAGES_PER_READ,
      1,
    ])
    fails = true
    held.mayHaveMoved()
    await settle()
    expect(held.fateOf('msg_0')).toBe('waiting')
  })
})

describe('what the row says', () => {
  const card = (became?: HeldMessageFate) =>
    outgoingCard(
      {
        summary: '{"agent":"W1.2","text":"Count the spoons."}',
        result: { ok: true, summary: 'Held for conversation W1.2: it goes out when it is free.' },
      },
      {
        tool: 'message_agent',
        sent: {
          toProfile: 'ada',
          toConversation: 'sess_b',
          kind: 'note',
          delivery: 'queued',
          messageId: 'msg_1',
          text: 'Count the spoons.',
          clipped: false,
        },
      },
      null,
      null,
      null,
      became,
    )

  it.each<[HeldMessageFate | undefined, string]>([
    ['waiting', 'held · goes when its turn ends'],
    ['sent', 'sent'],
    ['not-sent', 'not sent'],
    ['maybe-sent', 'maybe sent'],
    ['not-found', ''],
    [undefined, ''],
  ])('%s reads “%s”, and the old answer is not drawn under it', (became, word) => {
    expect(outgoingStateWord(card(became))).toBe(word)
    expect(card(became).receipt).toBeNull()
  })
})
