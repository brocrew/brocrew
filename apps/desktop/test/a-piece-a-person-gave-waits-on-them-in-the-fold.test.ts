import { describe, expect, it } from 'vitest'
import type { PieceRow, TaskState, WorkGivenEvent } from '../src/shared/task-contracts'
import type { PersistedEventInfo, TranscriptEvent } from '../src/shared/conversation-events'
import { TASK_IS_OPEN } from '../src/shared/work-report-contracts'
import { derivePieces, givenByAConversation } from '../src/shared/tasks'
import { aStallItsGiverCanBeToldOf } from '../src/shared/stalled-work'
import { noStall } from './person-work-stall-fixture'

// ─────────────────────────────────────────────────────────────────────────────────────────────
// The fold rig — the row/theTask helpers of a-turn-on-its-owner-drives-its-work.test.ts, but
// reading every row of the fold.
// ─────────────────────────────────────────────────────────────────────────────────────────────

let ordinal = 0
let clock = 5_000_000

const row = (event: TranscriptEvent): PersistedEventInfo => ({
  ordinal: ordinal++,
  at: (clock += 1_000),
  event,
})

const givenTo = (
  piece: string,
  label: string,
  givenBy: string | null,
  extra: Partial<WorkGivenEvent> = {},
): TranscriptEvent => ({
  type: 'work_given',
  piece,
  label,
  parent: 'work_root',
  givenBy,
  title: `the work ${label}`,
  brief: `do ${label}`,
  ...extra,
})

const working: TranscriptEvent = { type: 'status', state: 'working' }
const idle: TranscriptEvent = { type: 'status', state: 'idle' }
const turnEnds: TranscriptEvent = { type: 'turn', state: 'completed' }
const aTurnOpens = (text: string, drives?: string): TranscriptEvent =>
  drives === undefined ? { type: 'user_turn', text } : { type: 'user_turn', text, drives }
const queued = (messageId: string, drives?: string): TranscriptEvent =>
  ({
    type: 'message_queued',
    messageId,
    kind: 'notice',
    text: 'the notes',
    ...(drives === undefined ? {} : { drives }),
  }) as TranscriptEvent
const unqueued = (messageId: string, reason: 'sent' | 'abandoned'): TranscriptEvent =>
  ({ type: 'message_unqueued', messageId, reason, text: 'the notes' }) as TranscriptEvent

/** Every piece the ledger folds into, by its id. */
const theFold = (entries: TranscriptEvent[], backgroundWakesIt = false): Map<string, PieceRow> => {
  ordinal = 0
  clock = 5_000_000
  const folded = derivePieces('sess_owner', entries.map(row), { backgroundWakesIt })
  return new Map(folded.map((one) => [one.piece, one]))
}

const pieceIn = (fold: Map<string, PieceRow>, piece: string): PieceRow => {
  const found = fold.get(piece)
  if (found === undefined) throw new Error(`the fold has no piece ${piece}`)
  return found
}

describe('D-016 · commit 6 · the fold — a piece a person gave waits on them', () => {
  // A is a person's (taken on); B was given by a conversation. Same ledger, same drive.
  const A = givenTo('work_a', 'W1.1', null)
  const B = givenTo('work_b', 'W1.2', 'sess_giver')
  // ⚑ **F097 · the giver's note opens the drive**: a turn a person's own words opened would leave B
  // waiting on them (`a-turn-a-person-opened-waits-on-them.test.ts`), and this pair is about who
  // GAVE the piece.
  const theGiversNote: TranscriptEvent = {
    type: 'user_turn',
    text: 'go',
    attribution: 'app_authored',
    relayedFrom: 'sess_giver',
    says: 'note',
  }
  const endedOverBoth: TranscriptEvent[] = [A, B, working, theGiversNote, turnEnds, idle]

  it('F1 · a piece a person gave waits on them after a turn their own words opened; any other drive’s end stalls it; the next turn puts it back to working', () => {
    // The person's own words opened the turn, and it ended on its own: their piece waits on them —
    // no cause, no time, nobody who asked — and it is still open.
    const asked = pieceIn(theFold([A, B, working, aTurnOpens('go'), turnEnds, idle]), 'work_a')
    expect(asked.state).toBe<TaskState>('waiting-on-the-person-who-asked')
    expect(asked).toMatchObject(noStall)
    expect(TASK_IS_OPEN[asked.state]).toBe(true)

    // The same turn, interrupted: the person was asked nothing, so their piece stalls with the cause.
    const cut = pieceIn(
      theFold([A, B, working, aTurnOpens('go'), { type: 'turn', state: 'interrupted' }, idle]),
      'work_a',
    )
    expect(cut).toMatchObject({ state: 'stalled', stalledBecause: 'turn_interrupted' })

    // A stop asked, and the turn completing on its own all the same: whoever asked is owed the stall.
    const stopAsked = pieceIn(
      theFold([
        A,
        B,
        working,
        aTurnOpens('go'),
        { type: 'work_interrupted', by: 'a-person' },
        turnEnds,
        idle,
      ]),
      'work_a',
    )
    expect(stopAsked).toMatchObject({ state: 'stalled', stalledBecause: 'turn_ended' })

    // A turn the giver's note opened asked the person nothing either: their piece stalls with the
    // turn's cause, as the conversation's piece does — and nobody is told (no giver).
    const ended = theFold(endedOverBoth)
    const a = pieceIn(ended, 'work_a')
    const b = pieceIn(ended, 'work_b')
    expect(a).toMatchObject({ state: 'stalled', stalledBecause: 'turn_ended', giver: null })
    expect(a.stalledAt).not.toBeNull()
    expect(b).toMatchObject({ state: 'stalled', stalledBecause: 'turn_ended' })
    expect(aStallItsGiverCanBeToldOf(a)).toBe(false)

    // The next turn, in either provider's order, puts both back to working.
    for (const [order, next] of [
      ['status first (Claude)', [working]],
      ['user_turn first (Codex)', [aTurnOpens('and another thing')]],
    ] as const) {
      const again = theFold([...endedOverBoth, ...next])
      expect(pieceIn(again, 'work_a'), order).toMatchObject({ state: 'working', ...noStall })
      expect(pieceIn(again, 'work_b'), order).toMatchObject({ state: 'working', ...noStall })
    }

    // A turn that names a piece drives it and no other: this one drives B, so A stays stalled.
    const naming = theFold([...endedOverBoth, aTurnOpens('for the giver', 'work_b')])
    expect(pieceIn(naming, 'work_b')).toMatchObject({ state: 'working', ...noStall })
    expect(pieceIn(naming, 'work_a')).toMatchObject({
      state: 'stalled',
      stalledBecause: 'turn_ended',
    })
  })

  it('F1b · a wake that goes on with the person’s own turn keeps the piece waiting on them; a wake after a giver’s note does not', () => {
    // The person's own turn leaves a background task running; it ends, and its provider wakes the
    // conversation, which reports and ends on its own. ⚑ A wake has no words of its own: it goes on
    // from the turn the person's words opened, so it answers them.
    const running = {
      type: 'background_work',
      running: [{ id: 'bg_1', description: 'npm run build' }],
      source: 'test',
    } as TranscriptEvent
    const finished = {
      type: 'background_work',
      ended: { id: 'bg_1', outcome: 'completed' },
      source: 'test',
    } as TranscriptEvent
    const theWake: TranscriptEvent[] = [
      working,
      { type: 'turn', state: 'completed', startedBy: 'the-provider' },
      idle,
    ]
    const afterThePersons = theFold(
      [A, working, aTurnOpens('build it'), running, turnEnds, idle, finished, ...theWake],
      true,
    )
    expect(pieceIn(afterThePersons, 'work_a')).toMatchObject({
      state: 'waiting-on-the-person-who-asked',
      ...noStall,
    })
    // ⛔ The control: the same wake after a turn the giver's note opened asked the person nothing,
    // so the piece stalls with the turn's cause.
    const afterTheGivers = theFold(
      [A, working, theGiversNote, running, turnEnds, idle, finished, ...theWake],
      true,
    )
    expect(pieceIn(afterTheGivers, 'work_a')).toMatchObject({
      state: 'stalled',
      stalledBecause: 'turn_ended',
    })
  })

  it('F2 · a message waiting in the queue holds only the piece it drives', () => {
    const A2 = givenTo('work_a', 'W1.1', null)
    const B2 = givenTo('work_b', 'W1.2', null)
    const midTurn: TranscriptEvent[] = [A2, B2, working, aTurnOpens('go')]
    const endedWith = (held: TranscriptEvent): TranscriptEvent[] => [
      ...midTurn,
      held,
      turnEnds,
      idle,
    ]

    // m1 drives A: A is held for the message that will drive it, B is not held for anything.
    const holding = theFold(endedWith(queued('m1', 'work_a')))
    expect(pieceIn(holding, 'work_a')).toMatchObject({ state: 'working', ...noStall })
    expect(pieceIn(holding, 'work_b').state).toBe<TaskState>('waiting-on-the-person-who-asked')

    // m1 goes out and its turn drives A: A works, B still waits on the person.
    const sent = theFold([
      ...endedWith(queued('m1', 'work_a')),
      unqueued('m1', 'sent'),
      aTurnOpens('the notes', 'work_a'),
    ])
    expect(pieceIn(sent, 'work_a')).toMatchObject({ state: 'working', ...noStall })
    expect(pieceIn(sent, 'work_b').state).toBe<TaskState>('waiting-on-the-person-who-asked')

    // m1 is abandoned: nothing will drive A now, so A waits on the person AT that row, and not before.
    const beforeIt = endedWith(queued('m1', 'work_a'))
    expect(pieceIn(theFold(beforeIt), 'work_a').state).toBe<TaskState>('working')
    const abandoned = theFold([...beforeIt, unqueued('m1', 'abandoned')])
    expect(pieceIn(abandoned, 'work_a').state).toBe<TaskState>('waiting-on-the-person-who-asked')
    expect(pieceIn(abandoned, 'work_a')).toMatchObject(noStall)
    expect(pieceIn(abandoned, 'work_b').state).toBe<TaskState>('waiting-on-the-person-who-asked')

    // The paired positive: a message that names no piece drives EVERY open piece, so while it waits
    // both read working, and when it is abandoned both wait on the person.
    const unnamed = theFold(endedWith(queued('m1')))
    expect(pieceIn(unnamed, 'work_a').state).toBe<TaskState>('working')
    expect(pieceIn(unnamed, 'work_b').state).toBe<TaskState>('working')
    const unnamedAbandoned = theFold([...endedWith(queued('m1')), unqueued('m1', 'abandoned')])
    for (const piece of ['work_a', 'work_b']) {
      expect(pieceIn(unnamedAbandoned, piece).state, piece).toBe<TaskState>(
        'waiting-on-the-person-who-asked',
      )
    }
  })

  it("F3 · a restart stalls a person's working piece with nobody to tell, and leaves one already waiting on the person alone", () => {
    const restart = (...pieces: string[]): TranscriptEvent =>
      ({ type: 'work_restarted', pieces }) as TranscriptEvent

    // Ledger 1: both were working when the app went away.
    const both = theFold([A, B, restart('work_a', 'work_b')])
    const a = pieceIn(both, 'work_a')
    const b = pieceIn(both, 'work_b')
    expect(a).toMatchObject({ state: 'stalled', stalledBecause: 'app_restarted' })
    expect(b).toMatchObject({ state: 'stalled', stalledBecause: 'app_restarted' })
    // A person gave A, so there is nobody to tell; a conversation gave B, so its giver is told.
    expect(givenByAConversation(a)).toBe(false)
    expect(aStallItsGiverCanBeToldOf(a)).toBe(false)
    expect(givenByAConversation(b)).toBe(true)
    expect(aStallItsGiverCanBeToldOf(b)).toBe(true)

    // Ledger 2: A already waits on the person when a restart names it — the row leaves it alone.
    const waiting = theFold([A, working, aTurnOpens('go'), turnEnds, idle])
    expect(pieceIn(waiting, 'work_a').state).toBe<TaskState>('waiting-on-the-person-who-asked')
    const restarted = theFold([A, working, aTurnOpens('go'), turnEnds, idle, restart('work_a')])
    expect(pieceIn(restarted, 'work_a').state).toBe<TaskState>('waiting-on-the-person-who-asked')
    expect(pieceIn(restarted, 'work_a')).toMatchObject(noStall)
  })
})
