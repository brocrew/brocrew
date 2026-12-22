import { expect, it, vi } from 'vitest'
import type { SessionHandle } from '@brobot2/runtime'
import type { SessionMachine } from '../../../packages/runtime/src/internal/session-machine'
import type { RuntimeHost } from '../src/main/runtime/runtime-host'
import { aServiceWorld, callAs, type AServiceWorld } from './helpers/a-service-world'

// Card 1666: an agent whose message or answer started a turn the provider refused is told so,
// once, in the notice a giver and an asker already get. A turn that ends any other way tells it
// nothing new.

const reason = 'The fictional request was declined. Try rephrasing your request.'
const blocked = {
  blocked: {
    because: 'blocked-by-provider' as const,
    reason,
    message: `Fictional service blocked this message: ${reason}`,
  },
}
const machineOf = (handle: SessionHandle) =>
  (handle as unknown as { machine: SessionMachine }).machine

/**
 * A helper holding a piece, with a caller beside its giver, between turns. The cases stop it
 * before they write to it, as a conversation whose provider refuses every turn usually is: what
 * reaches it next starts it again.
 */
async function aHelperWithAPiece(world: AServiceWorld) {
  world.anAgent('giver', 'normal')
  world.anAgent('caller', 'normal')
  world.anAgent('helper', 'normal', 'codex')
  const host = world.aHost()
  // The helper takes its giver's mode, and an unattended turn ends without a permission card.
  const { sessionId: giver } = await host.createSession(
    { provider: 'claude', profileId: 'giver', cwd: world.folder, approvalMode: 'auto' },
    world.window,
  )
  const caller = await world.aPersonOpens(host, 'caller')
  const given = await world.gives(host, giver, 'helper')
  if (!given.ok) throw new Error('The fictional give was refused.')
  await vi.waitFor(() => expect(world.handleOf('helper').status()).toBe('idle'))
  return { host, giver, caller, helper: given.owner, label: given.label }
}

/** The turns handed to a profile that carry these words. */
const toldTo = (world: AServiceWorld, as: string, words: string) =>
  world.sent.filter((one) => one.as === as && one.words.includes(words)).map((one) => one.words)

/** Waits until the helper's running turn is the one carrying these words. */
async function itsTurnCarries(world: AServiceWorld, words: string) {
  await vi.waitFor(() => expect(toldTo(world, 'helper', words)).toHaveLength(1))
  await vi.waitFor(() => expect(world.handleOf('helper').status()).toBe('working'))
}

/** One reconciliation of the holder, and every notice it sends the target, settled. */
async function reconcile(host: RuntimeHost, holder: string, target: string) {
  const lane = host as unknown as {
    workReconciler: { run(holders: Set<string>): Promise<void> }
    deliveryAndWindow: { afterWhatArrivedFirst<T>(id: string, then: () => Promise<T>): Promise<T> }
  }
  await lane.workReconciler.run(new Set([holder]))
  await lane.deliveryAndWindow.afterWhatArrivedFirst(target, async () => undefined)
}

/** The refusal notices the holder's ledger records as planned for the target. */
const noticesPlannedFor = (world: AServiceWorld, holder: string, target: string) =>
  world.store
    .reconciliationReceiptsForOwner(holder)
    .filter(
      (one) =>
        one.kind === 'provider-turn-failed' && one.target === target && one.outcome === 'planned',
    ).length

/** The provider refuses the helper's running turn. */
const refuseTheHelpersTurn = (world: AServiceWorld) =>
  machineOf(world.handleOf('helper')).completeTurn('failed', reason, undefined, undefined, blocked)

/** Holds the helper's next turn working, so the test decides how it ends. */
function holdTheNextTurn(world: AServiceWorld) {
  let release!: () => void
  world.turnsWait = new Promise<void>((resolve) => {
    release = resolve
  })
  return () => release()
}

it('tells an agent that the provider refused the turn its message started, once', async () => {
  const world = aServiceWorld()
  try {
    const { host, caller, helper } = await aHelperWithAPiece(world)
    await host.close(helper, world.window)
    const hold = holdTheNextTurn(world)
    const sent = await callAs(host, caller, 'message_agent', {
      agent: helper,
      text: 'A fictional note for the helper.',
    })
    expect(sent.structured, sent.text).toMatchObject({ outcome: 'ok' })
    await itsTurnCarries(world, 'A fictional note for the helper.')
    refuseTheHelpersTurn(world)
    await vi.waitFor(() => expect(toldTo(world, 'caller', reason)).toHaveLength(1))
    const [notice] = toldTo(world, 'caller', reason)
    expect(notice).toContain('ended because the provider blocked the message')
    expect(notice).toContain('What you sent that it refused: “A fictional note for the helper.”')
    hold()
    await host.closeAll()
    await world.aHost().closeAll()
    expect(toldTo(world, 'caller', reason)).toHaveLength(1)
  } finally {
    await world.cleanUp()
  }
})

it('tells an agent that the provider refused the turn its answer started', async () => {
  const world = aServiceWorld()
  try {
    const { host, giver, helper, label } = await aHelperWithAPiece(world)
    const asked = await callAs(host, helper, 'ask_question', {
      who_answers: 'the-parent',
      piece: label,
      question: 'Which fictional colour first?',
    })
    expect(asked.structured, asked.text).toMatchObject({ outcome: 'ok' })
    await vi.waitFor(() => expect(world.handleOf('helper').status()).toBe('idle'))
    await host.close(helper, world.window)
    const hold = holdTheNextTurn(world)
    const answered = await callAs(host, giver, 'answer_question', {
      question: asked.structured.question,
      asked_by: helper,
      answers: [{ part: 'answer', answer: ['Fictional blue'] }],
      interrupt: false,
    })
    expect(answered.structured, answered.text).toMatchObject({ outcome: 'ok' })
    await itsTurnCarries(world, 'Fictional blue')
    refuseTheHelpersTurn(world)
    const refused = () => toldTo(world, 'giver', 'What you sent that it refused')
    await vi.waitFor(() => expect(refused()).toHaveLength(1))
    expect(refused()[0]).toContain('Fictional blue')
    hold()
  } finally {
    await world.cleanUp()
  }
})

const endings: readonly (readonly [string, (handle: SessionHandle) => void])[] = [
  ['completes', () => undefined],
  [
    'fails on a usage limit',
    (handle) =>
      machineOf(handle).completeTurn('failed', 'You have reached your fictional usage limit.', {
        provider: 'codex',
        window: 'fictional-usage',
      }),
  ],
  [
    'fails for a passing reason',
    (handle) => machineOf(handle).completeTurn('failed', 'The fictional connection dropped.'),
  ],
]

it.each(endings)('a message whose turn %s tells its sender nothing', async (_how, end) => {
  const world = aServiceWorld()
  try {
    const { host, caller, helper } = await aHelperWithAPiece(world)
    await host.close(helper, world.window)
    const hold = holdTheNextTurn(world)
    const before = world.sent.filter((one) => one.as === 'caller').length
    await callAs(host, caller, 'message_agent', { agent: helper, text: 'A fictional note.' })
    await itsTurnCarries(world, 'A fictional note.')
    end(world.handleOf('helper'))
    hold()
    await vi.waitFor(() => expect(world.handleOf('helper').status()).not.toBe('working'))
    await host.closeAll()
    expect(world.sent.filter((one) => one.as === 'caller')).toHaveLength(before)
  } finally {
    await world.cleanUp()
  }
})

it('tells an agent that its question went into a refused turn', async () => {
  const world = aServiceWorld()
  try {
    const { host, caller, helper } = await aHelperWithAPiece(world)
    await host.close(helper, world.window)
    const hold = holdTheNextTurn(world)
    const asked = await callAs(host, caller, 'ask_question', {
      who_answers: 'an-agent',
      agent: helper,
      question: 'Which fictional room first?',
      interrupt: false,
    })
    expect(asked.structured, asked.text).toMatchObject({ outcome: 'ok' })
    await itsTurnCarries(world, 'Which fictional room first?')
    refuseTheHelpersTurn(world)
    await vi.waitFor(() => expect(toldTo(world, 'caller', reason)).toHaveLength(1))
    expect(toldTo(world, 'caller', reason)[0]).toContain(
      `Unanswered questions: ${String(asked.structured.question)}.`,
    )
    hold()
  } finally {
    await world.cleanUp()
  }
})

it('tells each sender of its own refusal, even when a newer turn was refused before it heard', async () => {
  // The helper stays running between turns, with no reminder turn of its own.
  const world = aServiceWorld({ holderReminders: 'declined' })
  try {
    world.anAgent('second', 'normal')
    const { host, caller, helper } = await aHelperWithAPiece(world)
    const second = await world.aPersonOpens(host, 'second')
    const hold = holdTheNextTurn(world)
    await callAs(host, caller, 'message_agent', {
      agent: helper,
      text: 'The first fictional note.',
    })
    await itsTurnCarries(world, 'The first fictional note.')
    // The caller cannot start yet, so its notice waits while the next turn is refused.
    await host.close(caller, world.window)
    let letItStart!: () => void
    world.startsWait = new Promise<void>((resolve) => {
      letItStart = resolve
    })
    refuseTheHelpersTurn(world)
    await vi.waitFor(() => expect(world.handleOf('helper').status()).not.toBe('working'))
    await callAs(host, second, 'message_agent', {
      agent: helper,
      text: 'The second fictional note.',
    })
    await itsTurnCarries(world, 'The second fictional note.')
    refuseTheHelpersTurn(world)
    await vi.waitFor(() => expect(toldTo(world, 'second', reason)).toHaveLength(1))
    expect(toldTo(world, 'second', reason)[0]).toContain('“The second fictional note.”')
    letItStart()
    world.startsWait = null
    await vi.waitFor(() => expect(toldTo(world, 'caller', reason)).toHaveLength(1))
    expect(toldTo(world, 'caller', reason)[0]).toContain('“The first fictional note.”')
    expect(toldTo(world, 'caller', reason)[0]).not.toContain('second fictional')
    hold()
  } finally {
    await world.cleanUp()
  }
})

it.each([
  [23, 1],
  [25, 0],
])(
  'a refusal %i hours old when it is first read tells its sender %i times',
  async (hours, times) => {
    // No reminder turn of the helper's own comes after the refusal and hides it.
    const world = aServiceWorld({ holderReminders: 'declined' })
    try {
      const { host, caller, helper } = await aHelperWithAPiece(world)
      await host.close(helper, world.window)
      // A refusal recorded before this build, so no notice was planned for its sender.
      const append = (event: Parameters<typeof world.store.append>[2]) =>
        world.store.append(helper, world.store.nextOrdinal(helper), event, world.clock++)
      append({
        type: 'user_turn',
        text: 'An earlier fictional note.',
        attribution: 'app_authored',
        relayedFrom: caller,
        says: 'note',
      })
      append({ type: 'turn', state: 'failed', ...blocked })
      world.clock += hours * 60 * 60_000
      await reconcile(host, helper, caller)
      if (times === 1)
        await vi.waitFor(() => expect(toldTo(world, 'caller', reason)).toHaveLength(1))
      await reconcile(host, helper, caller)
      await host.closeAll()
      expect(toldTo(world, 'caller', reason)).toHaveLength(times)
      expect(noticesPlannedFor(world, helper, caller)).toBe(times)
    } finally {
      await world.cleanUp()
    }
  },
)
