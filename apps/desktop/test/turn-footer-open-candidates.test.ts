import { rmSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { createSessionStore } from '../src/main/db/session-store'
import { TASK_IS_OPEN } from '../src/shared/work-report-contracts'
import { fixtureDatabase, fixtureFolder } from './lib/host-fixture'

describe('the turn footer reads open candidates', () => {
  let folder: string
  let db: ReturnType<typeof fixtureDatabase>
  let store: ReturnType<typeof createSessionStore>
  let clock: number

  beforeEach(() => {
    folder = fixtureFolder('turn-footer-candidates-')
    db = fixtureDatabase(folder)
    clock = 1000
    store = createSessionStore(db, () => clock++)
    for (const id of ['giver', 'holder', 'other-holder'])
      store.create({ id, provider: 'claude', profileId: id, cwd: folder, approvalMode: 'ask' })
  })

  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  const append = (event: TranscriptEvent, owner = 'holder') => {
    const ordinal = store.nextOrdinal(owner)
    store.append(owner, ordinal, event, clock++)
    return ordinal
  }

  const give = (piece: string, messageId?: string, owner = 'holder') => {
    const root = store.rootOf('giver')!
    const number = store.numberUnder(root.piece)
    const event = {
      type: 'work_given' as const,
      piece,
      parent: root.piece,
      label: `${root.label}.${number}`,
      givenBy: 'giver',
      title: 'Fictional work',
      brief: 'Do the work',
      ...(messageId === undefined ? {} : { messageId }),
    }
    store.recordGive(
      { ...event, number, owner, folder: null, inputs: [] },
      store.nextOrdinal(owner),
      event,
      clock++,
    )
    return event
  }

  const candidates = () => store.turnBlockCandidates('giver', 257).map((row) => row.piece)

  it('excludes every ending, with cancellation tied to the latest give and its brief', () => {
    give('replied')
    append({
      type: 'work_replied',
      piece: 'replied',
      outcome: 'done',
      summary: 'Done',
      resources: [],
    })
    give('closed')
    append({ type: 'work_closed', piece: 'closed', by: 'giver' })
    give('withdrawn')
    append({ type: 'work_taken_back', piece: 'withdrawn', by: 'giver' })
    give('cancelled', 'cancelled-brief')
    append({
      type: 'message_unqueued',
      messageId: 'cancelled-brief',
      reason: 'cancelled',
      text: '',
    })
    give('delivered', 'delivered-brief')
    append({ type: 'message_unqueued', messageId: 'delivered-brief', reason: 'sent', text: '' })
    give('other-brief', 'current-brief')
    append({ type: 'message_unqueued', messageId: 'old-brief', reason: 'cancelled', text: '' })
    append({ type: 'work_closed', piece: 'ending-before-give', by: 'giver' })
    give('ending-before-give')
    const givenAgain = give('given-again', 'first-brief')
    append({ type: 'work_closed', piece: givenAgain.piece, by: 'giver' })
    append({ ...givenAgain, messageId: 'second-brief' })
    append({ type: 'message_unqueued', messageId: 'first-brief', reason: 'cancelled', text: '' })
    give('other-owner', undefined, 'other-holder')
    append({ type: 'work_closed', piece: 'other-owner', by: 'giver' })

    const open = ['delivered', 'other-brief', 'ending-before-give', 'given-again', 'other-owner']
    expect(candidates()).toEqual([...open].reverse())
    expect(
      ['holder', 'other-holder']
        .flatMap((owner) =>
          store
            .turnBlockPiecesOwnedBy(owner)
            .filter((row) => TASK_IS_OPEN[row.state])
            .map((row) => row.piece),
        )
        .sort(),
    ).toEqual(open.sort())
  })

  it('keeps unknown and unreadable work visible to the fold and follows active generations', () => {
    give('torn')
    const ending = append({ type: 'work_closed', piece: 'torn', by: 'giver' })
    const change = db.prepare(
      "UPDATE events SET payload = ? WHERE session_id = 'holder' AND ordinal = ?",
    )
    change.run('{', ending)
    expect(candidates()).toEqual(['torn'])
    change.run(JSON.stringify({ type: 'work_closed', piece: 'torn', by: 'giver' }), ending)
    expect(candidates()).toEqual([])
    db.prepare("UPDATE events SET generation = 1 WHERE session_id = 'holder' AND ordinal = ?").run(
      ending,
    )
    expect(candidates()).toEqual(['torn'])
    db.prepare(
      `INSERT INTO derived_generation
      (session_id, active, normalizer_version, derived_through, highest, updated_at)
      VALUES ('holder', 1, 0, 0, 1, 0)
      ON CONFLICT(session_id) DO UPDATE SET active = 1`,
    ).run()
    // An ending with no readable give in that generation proves nothing.
    expect(candidates()).toEqual(['torn'])
    db.prepare(
      "UPDATE events SET generation = 1 WHERE session_id = 'holder' AND type = 'work_given'",
    ).run()
    expect(candidates()).toEqual([])
  })

  it('pages only open work in the existing newest-first order', () => {
    for (let i = 0; i < 10; i++) {
      give(`piece-${i}`)
      if (i % 2 === 0) append({ type: 'work_closed', piece: `piece-${i}`, by: 'giver' })
    }
    expect(store.turnBlockCandidates('giver', 0)).toEqual([])
    expect(store.turnBlockCandidates('missing', 5)).toEqual([])
    expect(store.turnBlockCandidates('giver', 3).map((row) => row.piece)).toEqual([
      'piece-9',
      'piece-7',
      'piece-5',
    ])
    expect(store.turnBlockCandidates('giver', 3, 'piece-5').map((row) => row.piece)).toEqual([
      'piece-3',
      'piece-1',
    ])
  })

  it("uses the fold's last duplicate JSON fields when deciding which work ended", () => {
    give('duplicate', 'current-brief')
    const ordinal = append({
      type: 'message_unqueued',
      messageId: 'current-brief',
      reason: 'sent',
      text: '',
    })
    const change = db.prepare(
      "UPDATE events SET type = ?, payload = ? WHERE session_id = 'holder' AND ordinal = ?",
    )
    const stillOpen = () => {
      expect(candidates()).toEqual(['duplicate'])
      expect(
        store
          .turnBlockPiecesOwnedBy('holder')
          .filter((row) => TASK_IS_OPEN[row.state])
          .map((row) => row.piece),
      ).toEqual(['duplicate'])
    }
    change.run(
      'message_unqueued',
      '{"type":"message_unqueued","messageId":"current-brief","reason":"cancelled","reason":"sent","text":""}',
      ordinal,
    )
    stillOpen()
    change.run(
      'work_closed',
      '{"type":"work_closed","piece":"duplicate","piece":"other","by":"giver"}',
      ordinal,
    )
    stillOpen()
    change.run(
      'work_closed',
      '{"type":"work_closed","type":"status","piece":"duplicate","state":"working","by":"giver"}',
      ordinal,
    )
    stillOpen()
    change.run(
      'message_unqueued',
      '{"type":"message_unqueued","messageId":"other","messageId":"current-brief","reason":"cancelled","text":""}',
      ordinal,
    )
    expect(candidates()).toEqual([])
    expect(store.turnBlockPiecesOwnedBy('holder').filter((row) => TASK_IS_OPEN[row.state])).toEqual(
      [],
    )
  })
})
