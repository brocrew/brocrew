import { expect, it } from 'vitest'
import type { SessionStore } from '../../src/main/db/session-store'
import type { RuntimeHost } from './test-host'
import type { WindowStoreReader } from '../../src/main/database/window-read-protocol'
import type { WindowReadEngine } from '../../src/main/db/window-read-engine'
import type { TranscriptEvent } from '../../src/shared/conversation-events'
import { agentToolsFor } from '../../src/main/runtime/agent-tools'
import { waitFor } from '../lib/f093-host'
import { settle } from './persisted-wait-revision-cases'

interface FiresOnceContext {
  host(): RuntimeHost
  replaceHost(value: RuntimeHost): void
  build(reader?: WindowStoreReader): RuntimeHost
  store(): SessionStore
  create(): Promise<{ owner: string; work: { piece: string; label: string } }>
  now(): number
  advanceTo(at: number): void
  cycle(): Promise<void>
  keepTurnsOpen(on: boolean): void
  closeConversation(owner: string): Promise<void>
  openReconciliationReader(): WindowReadEngine
  record(owner: string, event: TranscriptEvent): void
}

/**
 * 🔴 846 · a timed wait fires once, and fires again only when the agent sets a new time.
 * Seen in a release candidate: a child woke at its time, left the wait as it was, and got the same notice again
 * when the app restarted.
 */
export function registerATimedWaitFiresOnceCases(context: FiresOnceContext): void {
  const theTimeHasCome = (owner: string) =>
    context
      .store()
      .events(owner)
      .filter(
        ({ event }) =>
          event.type === 'message_queued' &&
          event.appNotice === 'a-work-wait-needs-attention' &&
          JSON.stringify(event).includes('the time it was waiting for has come'),
      ).length

  const waitUntil = async (owner: string, label: string, at: number) => {
    const set = await agentToolsFor(context.host(), owner)
      .tools.find((one) => one.name === 'update_work')!
      .call({
        piece: label,
        status: 'Check the fictional sample again at its time.',
        on: { time: new Date(at).toISOString() },
      })
    expect(set.structured).toMatchObject({ outcome: 'ok' })
  }

  // A launched app reads pieces and receipts through its window reader, from its fold checkpoint.
  let throughTheReader = false
  const restart = async () => {
    await context.host().closeAll()
    context.keepTurnsOpen(false)
    if (throughTheReader) {
      const engine = context.openReconciliationReader()
      context.replaceHost(
        context.build({
          read: async (query) => engine.read(query),
          close: async () => engine.close(),
        } as WindowStoreReader),
      )
    } else context.replaceHost(context.build())
    await settle()
    await context.cycle()
    await settle()
  }

  const aChild = async () => {
    const { owner } = await context.create()
    const tools = agentToolsFor(context.host(), owner).tools
    const made = await tools
      .find((one) => one.name === 'create_agent')!
      .call({ profile_slug: 'fictional-timed-worker' })
    expect(made.structured).toMatchObject({ outcome: 'ok' })
    const given = await tools
      .find((one) => one.name === 'give_work')!
      .call({
        profile: 'fictional-timed-worker',
        title: 'Fictional timed check',
        brief: 'Check the sample at its time.',
        definition_of_done: 'A checked sample.',
        to: 'new',
        conversation_title: 'Fictional timed check',
      })
    expect(given.structured).toMatchObject({ outcome: 'ok' })
    const child = (given.structured as { agent: string }).agent
    const piece = context.store().piecesOwnedBy(child).at(-1)!
    await settle()
    return { owner: child, label: piece.label, piece: piece.piece, giver: owner }
  }
  it('keeps a timed wait through a follow-up and wakes the holder once at its time', async () => {
    const child = await aChild()
    const at = context.now() + 60_000
    await waitUntil(child.owner, child.label, at)

    const sent = await agentToolsFor(context.host(), child.giver)
      .tools.find((one) => one.name === 'message_agent')!
      .call({
        agent: child.owner,
        piece: child.piece,
        kind: 'follow-up',
        text: 'A note about the fictional sample.',
      })
    expect(sent.structured).toMatchObject({ outcome: 'ok' })
    await settle()
    await context.cycle()

    expect(
      context
        .store()
        .piecesOwnedBy(child.owner)
        .find((piece) => piece.piece === child.piece)?.statusLine?.on,
    ).toEqual({ kind: 'time', at })
    expect(theTimeHasCome(child.owner)).toBe(0)

    context.advanceTo(at)
    await context.cycle()
    await waitFor(() => theTimeHasCome(child.owner) === 1, 'the timed wait reminder')
    await context.cycle()
    expect(theTimeHasCome(child.owner)).toBe(1)
  })

  const aRoot = async () => {
    const { owner, work } = await context.create()
    return { owner, label: work.label, piece: work.piece }
  }

  const firesOnceAcrossARestart =
    (
      make: () => Promise<{ owner: string; label: string; piece: string }>,
      restartsMidTurn: boolean,
      reader = false,
      between?: (owner: string, label: string, piece: string) => Promise<void>,
    ) =>
    async () => {
      throughTheReader = reader
      const { owner, label, piece } = await make()
      const ledger = () =>
        JSON.stringify({
          receipts: context.store().reconciliationReceipts(owner, piece),
          mentions: context
            .store()
            .events(owner)
            .filter(({ event }) => JSON.stringify(event).includes('the time it was waiting for'))
            .map(({ event }) => event.type),
        })
      const reminded = async (count: number) => {
        await waitFor(() => theTimeHasCome(owner) === count, 'the due notice')
        // Only the first life keeps its turns open; the restart is cut into the turn it woke.
        if (restartsMidTurn && count === 1)
          await waitFor(() => context.store().theOpenTurn(owner) !== null, 'the reminded turn')
        else await settle()
      }
      const first = context.now() + 60_000
      await waitUntil(owner, label, first)
      await settle()
      if (restartsMidTurn) {
        // The due notice wakes the closed conversation, and the turn it woke is still running at
        // the restart (RC28: woke 13:28:52Z, restarted 13:30:11Z).
        await context.closeConversation(owner)
        context.keepTurnsOpen(true)
      }
      context.advanceTo(first)
      await context.cycle()
      await reminded(1)
      expect(theTimeHasCome(owner)).toBe(1)
      await between?.(owner, label, piece)

      // The wait is unchanged: a restart does not fire it again.
      await restart()
      await restart()
      expect(theTimeHasCome(owner), ledger()).toBe(1)

      // A new time fires exactly once more, also across a restart.
      const second = context.now() + 60_000
      await waitUntil(owner, label, second)
      await context.cycle()
      expect(theTimeHasCome(owner)).toBe(1)
      context.advanceTo(second)
      await context.cycle()
      await reminded(2)
      await restart()
      expect(theTimeHasCome(owner), ledger()).toBe(2)
    }

  it(
    "a root's timed wait fires once; a restart with the wait unchanged does not repeat it, a new time fires once more",
    firesOnceAcrossARestart(aRoot, false),
  )
  it(
    "a child's timed wait fires once; a restart with the wait unchanged does not repeat it, a new time fires once more",
    firesOnceAcrossARestart(aChild, false),
  )
  it(
    "a root's timed wait fires once across restarts that read through the window reader",
    firesOnceAcrossARestart(aRoot, false, true),
  )
  it(
    "a child's timed wait fires once across restarts that read through the window reader",
    firesOnceAcrossARestart(aChild, false, true),
  )
  it(
    "a child's timed wait fires once when a restart that reads through the window reader cuts the turn it woke",
    firesOnceAcrossARestart(aChild, true, true),
  )
  it(
    "a child's timed wait fires once when the app restarts during the turn it woke",
    firesOnceAcrossARestart(aChild, true),
  )
  // RC28 (Ali, W6.95): between the first notice and the return launch, RC27 ran. A build without
  // card 799 reads the piece as held by its open person question and closes the incident.
  const anOlderBuildClosedTheIncident = async (owner: string, _label: string, piece: string) => {
    const last = context.store().reconciliationReceipts(owner, piece).at(-1)!
    context.record(owner, { ...last, step: 'resolved', outcome: 'resolved' } as TranscriptEvent)
  }
  // The same in one build: a question to the person asked after the wake holds the piece, and is
  // then withdrawn; the expired wait is still the one that already fired.
  const askedAndWithdrawn = async (owner: string, label: string) => {
    const tools = agentToolsFor(context.host(), owner).tools
    const asked = (
      await tools
        .find((one) => one.name === 'ask_question')!
        .call({ piece: label, who_answers: 'a-person', question: 'Is the fictional sample right?' })
    ).structured as { outcome: string; question: string }
    expect(asked).toMatchObject({ outcome: 'ok', question: expect.any(String) })
    await context.cycle()
    const withdrawn = await tools
      .find((one) => one.name === 'withdraw_question')!
      .call({ question: asked.question })
    expect(withdrawn.structured).toMatchObject({ outcome: 'ok' })
    await context.cycle()
  }
  it(
    "a child's fired timed wait does not fire again after an older build closed its incident",
    firesOnceAcrossARestart(aChild, false, false, anOlderBuildClosedTheIncident),
  )
  it(
    "a root's fired timed wait does not fire again after an older build closed its incident",
    firesOnceAcrossARestart(aRoot, false, false, anOlderBuildClosedTheIncident),
  )
  it(
    "a child's fired timed wait does not fire again after a question to the person comes and goes",
    firesOnceAcrossARestart(aChild, false, false, askedAndWithdrawn),
  )
}
