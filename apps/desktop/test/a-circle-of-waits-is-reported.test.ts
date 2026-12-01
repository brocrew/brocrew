import { describe, expect, it } from 'vitest'
import type { ReconciliationReceipt } from '../src/shared/reconciliation-contracts'
import type { WorkIncident } from '../src/shared/work-incidents'
import { reconciliationReceipt } from '../src/shared/work-reconciliation'
import {
  WorkReconciler,
  aStepStillNeedsItsNotice,
  type ReconciliationPiece,
  type ReminderProgress,
} from '../src/main/runtime/work-reconciliation'
import { incidentSays } from '../src/renderer/src/lib/work-waits'

const turnsSettle = async () => {
  for (let n = 0; n < 8; n++) await new Promise((resolve) => setImmediate(resolve))
}

/** A piece marked waiting on another, its wait set at `100 + revision`. */
const marked = (piece: string, holder: string, on: string, revision = 1): ReconciliationPiece => ({
  piece,
  label: `W${piece}`,
  holder,
  giver: `giver-of-${piece}`,
  disposition: 'waiting',
  issue: null,
  links: {
    driving: false,
    waitsOnPiece: on,
    line: { key: `${holder}:1:${revision}`, at: 100 + revision },
    childKeyStem: `${holder}:1:${revision}:child:`,
  },
})

/** Pieces read by a reconciler whose notices land; each `life()` is the reconciler after a restart. */
function aSweep(...pieces: ReconciliationPiece[]) {
  const clock = { now: 1_000 }
  let next = 0
  let failing = false
  const rows = new Map(pieces.map((one) => [one.piece, one]))
  const kept: ReconciliationReceipt[] = []
  const turns = new Map<string, ReminderProgress>()
  let verdictsMoved = 0
  const reads = {
    holders: () => [...new Set([...rows.values()].map((one) => one.holder))],
    pieces: (holders: ReadonlySet<string>) => {
      if (failing) throw new Error('a fictional read failure')
      return [...rows.values()].filter((one) => holders.has(one.holder))
    },
    receipts: (piece: string) => kept.filter((one) => one.piece === piece),
    keep: (_owner: string, row: Omit<ReconciliationReceipt, 'at'>) => {
      kept.push({ ...row, at: clock.now } as ReconciliationReceipt)
      return true
    },
    progress: (row: ReconciliationReceipt) => turns.get(row.messageId ?? '') ?? 'pending',
    deliver: () => Promise.resolve(true),
    id: () => `id-${String(++next)}`,
    now: () => clock.now,
    verdictsMoved: () => {
      verdictsMoved++
    },
  }
  const life = () => new WorkReconciler(reads)
  return {
    clock,
    life,
    reconciler: life(),
    set: (one: ReconciliationPiece) => rows.set(one.piece, one),
    drop: (piece: string) => rows.delete(piece),
    failReads: (fail: boolean) => {
      failing = fail
    },
    latest: (piece: string) => kept.filter((one) => one.piece === piece).at(-1),
    told: (piece: string) => kept.filter((one) => one.piece === piece && one.step !== 'resolved'),
    turnEnds: (receipt: ReconciliationReceipt | undefined) =>
      turns.set(receipt?.messageId ?? '', 'turn-ended'),
    neverArrived: (receipt: ReconciliationReceipt | undefined) =>
      turns.set(receipt?.messageId ?? '', 'not-delivered'),
    verdictsMoved: () => verdictsMoved,
  }
}

async function sweep(reconciler: WorkReconciler, holders?: ReadonlySet<string>) {
  await reconciler.run(holders)
  await turnsSettle()
}

describe('589 · the work check reports pieces that wait on each other', () => {
  const busy = (one: ReconciliationPiece): ReconciliationPiece => ({
    ...one,
    links: { ...one.links!, driving: true },
  })

  it('the full sweep that finds a circle tells nobody; the next full sweep tells each holder', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('2')).toEqual([])
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({
      kind: 'wait-circular',
      other: 'W2',
      waitKey: 'ada:1:1',
      since: 101,
      step: 'holder',
      outcome: 'delivered',
      target: 'ada',
    })
    expect(at.latest('2')).toMatchObject({ kind: 'wait-circular', other: 'W1', step: 'holder' })
  })

  it('a partial run at the reminded turn’s end keeps the incident; full sweeps go on to the giver, then the person', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    await sweep(at.reconciler)
    at.turnEnds(at.latest('1'))
    await sweep(at.reconciler, new Set(['ada']))
    expect(at.latest('1')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({
      kind: 'wait-circular',
      step: 'giver',
      target: 'giver-of-1',
    })
    at.turnEnds(at.latest('1'))
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({
      kind: 'wait-circular',
      step: 'person',
      outcome: 'listed',
    })
  })

  it('a full sweep cut short leaves the circles the last finished sweep found', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    at.failReads(true)
    await expect(at.reconciler.run()).rejects.toThrow('a fictional read failure')
    at.failReads(false)
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
  })

  it('after a restart, nothing is said until two full sweeps have found the circle', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    at.reconciler.close()
    const after = at.life()
    await sweep(after, new Set(['ada', 'bo']))
    await sweep(after)
    expect(at.told('1')).toEqual([])
    await sweep(after)
    expect(at.latest('1')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
  })

  it('a parent its child holds is keyed by that child and dated when the circle was first found', async () => {
    const parent: ReconciliationPiece = {
      ...marked('p', 'ada', 'unused'),
      links: { driving: false, waitsOnChildren: ['c'], childKeyStem: 'ada:1:child:' },
    }
    const at = aSweep(parent, marked('c', 'bo', 'p'))
    at.clock.now = 5_000
    await sweep(at.reconciler)
    at.clock.now = 6_000
    await sweep(at.reconciler)
    expect(at.latest('p')).toMatchObject({
      kind: 'wait-circular',
      other: 'Wc',
      waitKey: 'ada:1:child:c',
      since: 5_000,
    })
    expect(at.latest('c')).toMatchObject({ waitKey: 'bo:1:1', since: 101, other: 'Wp' })
  })

  it('a new mark with update_work (on) resolves it, on a marked piece and on a parent', async () => {
    const parent: ReconciliationPiece = {
      ...marked('p', 'ada', 'unused'),
      links: { driving: false, waitsOnChildren: ['c'], childKeyStem: 'ada:1:child:' },
    }
    const at = aSweep(parent, marked('c', 'bo', 'p'))
    await sweep(at.reconciler)
    await sweep(at.reconciler)
    expect(at.latest('p')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
    const remarked = marked('p', 'ada', 'x')
    at.set(marked('c', 'bo', 'p', 2))
    at.set({ ...remarked, links: { ...remarked.links!, waitsOnChildren: ['c'] } })
    await sweep(at.reconciler)
    expect(at.latest('c')).toMatchObject({ step: 'resolved' })
    expect(at.latest('p')).toMatchObject({ step: 'resolved' })
  })

  it('a holder working keeps a circle from being found, and pauses a found one without ending it', async () => {
    const idle = marked('1', 'ada', '2')
    const at = aSweep(busy(idle), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    await sweep(at.reconciler)
    expect(at.told('2')).toEqual([])
    at.set(idle)
    await sweep(at.reconciler)
    at.set(busy(idle))
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('2')).toEqual([])
    at.set(idle)
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
    expect(at.latest('2')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
  })

  it('while one holder works on its reminder, the other’s incident neither ends nor moves on', async () => {
    const idle = marked('1', 'ada', '2')
    const at = aSweep(idle, marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    await sweep(at.reconciler)
    at.set(busy(idle))
    at.turnEnds(at.latest('2'))
    await sweep(at.reconciler)
    expect(at.latest('2')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
    at.set(idle)
    await sweep(at.reconciler)
    expect(at.latest('2')).toMatchObject({ kind: 'wait-circular', step: 'giver' })
  })

  it('a circle whose other piece now waits elsewhere is not told', async () => {
    const elsewhere: ReconciliationPiece = { ...marked('3', 'cy', 'x'), disposition: 'working' }
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'), elsewhere)
    await sweep(at.reconciler)
    at.set(marked('2', 'bo', '3', 2))
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('2')).toEqual([])
  })

  it('a circle broken two steps away is not told', async () => {
    const elsewhere: ReconciliationPiece = { ...marked('4', 'dee', 'x'), disposition: 'working' }
    const at = aSweep(
      marked('1', 'ada', '2'),
      marked('2', 'bo', '3'),
      marked('3', 'cy', '1'),
      elsewhere,
    )
    await sweep(at.reconciler)
    at.set(marked('3', 'cy', '4', 2))
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('2')).toEqual([])
  })

  it('a circle with a piece the sweep no longer reads, as an ended piece is left out, is not told', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '3'), marked('3', 'cy', '1'))
    await sweep(at.reconciler)
    at.drop('3')
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('2')).toEqual([])
  })

  it('a holder at work does not carry its piece onto a different circle', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'), marked('3', 'cy', '1'))
    await sweep(at.reconciler)
    const moved = marked('1', 'ada', '3', 2)
    at.set(busy(moved))
    await sweep(at.reconciler)
    at.set(moved)
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('3')).toEqual([])
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({ kind: 'wait-circular', other: 'W3' })
  })

  it('a holder at work does not carry a circle that changed elsewhere', async () => {
    const idle = marked('1', 'ada', '2')
    const at = aSweep(idle, marked('2', 'bo', '1'), marked('3', 'cy', '1'))
    await sweep(at.reconciler)
    at.set(busy(idle))
    at.set(marked('2', 'bo', '3', 2))
    await sweep(at.reconciler)
    at.set(idle)
    await sweep(at.reconciler)
    expect(at.told('1')).toEqual([])
    expect(at.told('3')).toEqual([])
    await sweep(at.reconciler)
    expect(at.latest('3')).toMatchObject({ kind: 'wait-circular', other: 'W1' })
  })

  it('a piece with a way out through another child, into a loop that broke, is not told', async () => {
    const parent = marked('A', 'ada', 'B')
    const at = aSweep(
      { ...parent, links: { ...parent.links!, waitsOnChildren: ['B', 'C'] } },
      marked('B', 'bo', 'A'),
      marked('C', 'cy', 'D'),
      marked('D', 'dee', 'C'),
    )
    await sweep(at.reconciler)
    const onAPerson = marked('C', 'cy', 'D', 2)
    at.set({ ...onAPerson, links: { ...onAPerson.links!, waitsOnMore: true } })
    await sweep(at.reconciler)
    expect(at.told('A')).toEqual([])
    expect(at.told('B')).toEqual([])
  })

  it('a circle a working piece of another loop could still wake is paused, not told', async () => {
    const parent = marked('A', 'ada', 'B')
    const withChild = { ...parent, links: { ...parent.links!, waitsOnChildren: ['C'] } }
    const child = marked('C', 'cy', 'D')
    const at = aSweep(withChild, marked('B', 'bo', 'A'), child, marked('D', 'dee', 'C'))
    await sweep(at.reconciler)
    at.set(busy(child))
    await sweep(at.reconciler)
    expect(at.told('A')).toEqual([])
    expect(at.told('B')).toEqual([])
    expect(at.reconciler.howItStands('A', 'ada:1:1')).toBe('paused')
  })

  it('says a confirmed circle stands, is paused while its own holder works, or is broken once its piece no longer carries the key', async () => {
    const one = marked('1', 'ada', '2')
    const at = aSweep(one, marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    expect(at.reconciler.howItStands('1', 'ada:1:1')).toBe('broken')
    await sweep(at.reconciler)
    expect(at.reconciler.howItStands('1', 'ada:1:1', one)).toBe('standing')
    expect(at.reconciler.howItStands('1', 'ada:1:1', busy(one))).toBe('paused')
    expect(at.reconciler.howItStands('1', 'ada:1:9', one)).toBe('broken')
    expect(at.reconciler.howItStands('1', 'ada:1:1', marked('1', 'ada', '3', 2))).toBe('broken')
    const cleared: ReconciliationPiece = {
      piece: '1',
      label: 'W1',
      holder: 'ada',
      giver: 'giver-of-1',
      disposition: 'working',
      issue: null,
    }
    expect(at.reconciler.howItStands('1', 'ada:1:1', cleared)).toBe('broken')
  })

  it('a piece that left its circle and stalled ends the circle’s incident before anything else', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    await sweep(at.reconciler)
    at.turnEnds(at.latest('1'))
    at.set({
      piece: '1',
      label: 'W1',
      holder: 'ada',
      giver: 'giver-of-1',
      disposition: 'unresolved',
      issue: { kind: 'stopped', since: 7, cause: 'turn_ended' },
    })
    await sweep(at.reconciler, new Set(['ada']))
    const circle = at.told('1').filter((one) => one.kind === 'wait-circular')
    expect(circle.map((one) => one.step)).toEqual(['holder', 'holder'])
    expect(at.latest('1')).toMatchObject({ kind: 'stopped', step: 'holder' })
  })

  it('a paused circle does not move on, even when its holder’s notice never arrived', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    await sweep(at.reconciler)
    at.neverArrived(at.latest('1'))
    at.set(busy(marked('2', 'bo', '1')))
    await sweep(at.reconciler)
    expect(at.latest('1')).toMatchObject({ kind: 'wait-circular', step: 'holder' })
  })

  it('a full sweep that judges the circles differently from the sweep before says so, with no row to say it', async () => {
    const at = aSweep(marked('1', 'ada', '2'), marked('2', 'bo', '1'))
    await sweep(at.reconciler)
    expect(at.verdictsMoved()).toBe(0)
    await sweep(at.reconciler)
    expect(at.verdictsMoved()).toBe(1)
    await sweep(at.reconciler)
    expect(at.verdictsMoved()).toBe(1)
    at.set(busy(marked('2', 'bo', '1')))
    await sweep(at.reconciler)
    expect(at.reconciler.howItStands('1', 'ada:1:1')).toBe('paused')
    expect(at.verdictsMoved()).toBe(2)
    at.set(marked('2', 'bo', '1'))
    await sweep(at.reconciler, new Set(['bo']))
    expect(at.verdictsMoved()).toBe(2)
    await sweep(at.reconciler)
    expect(at.reconciler.howItStands('1', 'ada:1:1')).toBe('standing')
    expect(at.verdictsMoved()).toBe(3)
    at.drop('2')
    await sweep(at.reconciler)
    expect(at.verdictsMoved()).toBe(4)
  })

  it('a circle’s notice still goes only while its circle stands, whatever its piece reads as', () => {
    const row = (disposition: ReconciliationPiece['disposition']): ReconciliationPiece => ({
      piece: '1',
      label: 'W1',
      holder: 'ada',
      giver: null,
      disposition,
      issue: null,
    })
    expect(aStepStillNeedsItsNotice(row('working'), 'k', () => 'broken')).toBe(false)
    expect(aStepStillNeedsItsNotice(row('unresolved'), 'k', () => 'broken')).toBe(false)
    expect(aStepStillNeedsItsNotice(row('waiting'), 'k', () => 'paused')).toBe(true)
    expect(aStepStillNeedsItsNotice(row('ended'), 'k', () => 'standing')).toBe(false)
    expect(aStepStillNeedsItsNotice(row('working'), undefined, () => 'broken')).toBe(true)
    expect(aStepStillNeedsItsNotice(row('waiting'), undefined, () => 'standing')).toBe(false)
  })

  it('the stored step keeps the other piece’s label', () => {
    expect(
      reconciliationReceipt(
        {
          type: 'work_reconciliation',
          incident: 'fictional-incident',
          piece: 'fictional-piece',
          kind: 'wait-circular',
          other: 'W1.3',
          since: 1,
          step: 'person',
          outcome: 'listed',
        },
        2,
      ),
    ).toMatchObject({ kind: 'wait-circular', other: 'W1.3' })
  })

  it('Waiting on you says the two pieces wait on each other, or that its work waits back on it', () => {
    const row: WorkIncident = {
      piece: 'fictional-piece',
      label: 'W1.2',
      title: null,
      holder: 'fictional-holder',
      holderName: 'Ada',
      giver: null,
      giverName: null,
      kind: 'wait-circular',
      since: 1,
    }
    expect(incidentSays({ ...row, other: 'W1.3' }, 2)).toBe(
      'W1.2 with Ada and W1.3 wait on each other. Look to see where it stands.',
    )
    expect(incidentSays(row, 2)).toBe(
      'W1.2 with Ada waits on work that waits back on it. Look to see where it stands.',
    )
  })
})
