import { footerCandidateReads } from './helpers/snapshot-window-reads'
import { expect, it } from 'vitest'
import { rowsUnreadOnce } from '../src/shared/rows-unread'
import { readLocalTimeFrom } from '../src/shared/local-time'
import { aServiceWorld } from './helpers/a-service-world'

/**
 * A performance fix for the 17-second piecesGivenBy read must keep these provider words byte
 * for byte and include this file in its focused tests. Change the expectation only with separate
 * approval for a deliberate change to the words.
 */
it.each(['cold', 'uncounted', 'counted'] as const)(
  'hands the provider the exact given-work turn after a %s read',
  async (read) => {
    const world = aServiceWorld()
    readLocalTimeFrom(() => ({ before: 0, changes: [], rule: null }))
    try {
      world.anAgent('giver', 'normal')
      world.anAgent('helper', 'normal')
      await world.store.renameAgentDisplayName('giver', 'Room planner')
      const host = world.aHost({
        ...footerCandidateReads(world.store, world.db),
        deferStartupUntilFirstList: true,
      })
      const giver = await world.aPersonOpens(host, 'giver')
      const owner = await world.aRecordedWorker(giver, 'helper')
      const root = world.store.rootOf(giver)!
      const number = world.store.numberUnder(root.piece)
      const task = {
        piece: 'work_fictional',
        parent: root.piece,
        givenBy: giver,
        title: 'Book the room',
        brief: 'Book the meeting room for Tuesday.',
      }
      const label = `${root.label}.${String(number)}`
      world.store.recordGive(
        { ...task, owner, number, folder: null, inputs: [] },
        world.store.nextOrdinal(owner),
        { ...task, type: 'work_given', label },
        world.clock++,
      )
      world.store.append(
        owner,
        world.store.nextOrdinal(owner),
        { type: 'user_turn', text: task.brief, drives: task.piece },
        world.clock++,
      )
      world.store.append(
        owner,
        world.store.nextOrdinal(owner),
        { type: 'turn', state: 'completed' },
        world.clock++,
      )
      await host.resumeSession(owner, world.window)

      // Finish the setup sweep before deliberately making only the kept work fold cold.
      while (host['workReconciler']?.currentPass()) await host['workReconciler']!.currentPass()

      // A write past the store invalidates the kept fold without changing the piece.
      world.db
        .prepare("UPDATE events SET payload = payload WHERE session_id = ? AND type = 'work_given'")
        .run(owner)
      expect(world.store.piecesAtHand(owner)).toBeNull()
      expect(world.store.questionsRoutedToAtHand(owner)).toEqual([])
      if (read !== 'cold') {
        const unread = read === 'counted' ? rowsUnreadOnce() : undefined
        expect(world.store.piecesGivenBy(giver, unread)).toContainEqual(
          expect.objectContaining({ piece: task.piece, giver }),
        )
      }

      world.clock = 9_600_000
      world.clockStep = 0
      const first = world.sent.length
      await host.send(owner, 'Continue the work.', world.window)
      const sent = world.sent.slice(first).find((turn) => turn.as === 'helper')?.words
      const waiting =
        read === 'counted'
          ? [
              'Waiting on you:',
              '- conversation W1 · Room planner gave you the current task and is waiting for it.',
            ]
          : []
      expect(sent).toBe(
        [
          'Sent by a person, typed into this app.',
          '',
          'You are answering a person. For a question about a piece another conversation gave you, ' +
            "use the-parent unless that piece's brief says otherwise. If no conversation gave you work, " +
            "use a-person when you need the person's decision. ask_question takes who_answers and there is no default.",
          '',
          'Continue the work.',
          '',
          '—',
          'This app adds what follows; the message above comes first.',
          'It is Thursday, January 1, 1970 at 02:40 AM.',
          ...waiting,
          'Your current work: task W1.1 · Book the room, in conversation W1.1 · Book the room.',
          'Update outdated work with update_work.',
          'Who started this conversation (observed at 1970-01-01T02:40:00.000Z).',
          '',
          'Room planner, conversation W1 · Room planner',
        ].join('\n'),
      )
    } finally {
      readLocalTimeFrom(() => null)
      await world.cleanUp()
    }
  },
)
