import type { PieceRow, TaskStallCause } from '../../shared/task-contracts'
import type {
  ReconciliationReceipt,
  WorkReconciliationEvent,
} from '../../shared/reconciliation-contracts'
import type { WorkIncidentKind } from '../../shared/work-incidents'
import { circularWaits, type SweptPiece } from './circular-waits'

export const WORK_RECONCILIATION_MS = 60_000

/**
 * How many holders a whole sweep reads before it lets other work run. A sweep reads every
 * conversation that ever held work; the first one after a launch folds each ledger afresh, which
 * in one piece holds the main thread for seconds.
 */
const HOLDERS_READ_AT_ONCE = 100

export type ReminderProgress = 'pending' | 'running' | 'turn-ended' | 'not-delivered'
export type WorkDisposition = 'working' | 'waiting' | 'ended' | 'unresolved' | 'unknown'

/** Card 589: how a validly waiting piece waits on other pieces, and the key each link stands on. */
interface WaitLinks extends Omit<SweptPiece, 'piece' | 'waiting'> {
  /** Its marked wait's key and when it was set, when the wait names a piece. */
  readonly line?: { readonly key: string; readonly at: number }
  /** A link to one of its children is keyed by this, then the child. */
  readonly childKeyStem: string
}

/** Card 589: the key a circle's incident is keyed by, when the incident is one, as its steps say. */
export function circleKeyOf(episode: readonly ReconciliationReceipt[]): string | undefined {
  return episode.some((one) => one.kind === 'wait-circular') ? episode.at(-1)?.waitKey : undefined
}

/** What the work check last read of a piece, for its circles. */
type Known = Pick<ReconciliationPiece, 'piece' | 'label' | 'disposition' | 'links'>

/** How a circle the last full sweep found stands now: as found, paused while a holder works, or not. */
export type CircleStands = 'standing' | 'paused' | 'broken'

/** How a full sweep judged the circle a piece is on, and the key it stands on. */
interface Verdict {
  readonly stands: Exclude<CircleStands, 'broken'>
  readonly waitKey: string
}

/** A piece on a circle, the next piece round it, and the whole circle by the key each piece stands on. */
interface Round {
  readonly waitsOn: string
  readonly through: 'its-wait' | 'its-child'
  readonly waitKey: string
  readonly links: WaitLinks
  readonly keys: ReadonlyMap<string, string>
}

/** A circle the last finished full sweep found, as one of its pieces stands on it. */
interface Circle extends Round {
  readonly other: string
  readonly since: number
}

/** The circles among these pieces, by piece; with `idle`, a holder at work does not break one. */
function roundsIn(pieces: ReadonlyMap<string, Known>, idle: boolean): ReadonlyMap<string, Round> {
  const rows: SweptPiece[] = [...pieces.values()].map((one) => ({
    piece: one.piece,
    waiting: one.disposition === 'waiting',
    ...(one.links ?? { driving: false }),
    driving: !idle && one.links?.driving === true,
  }))
  const circles = new Map<number, Map<string, string>>()
  const rounds = new Map<string, Round>()
  for (const round of circularWaits(rows)) {
    const links = pieces.get(round.piece)?.links
    const waitKey =
      round.through === 'its-wait'
        ? links?.line?.key
        : `${links?.childKeyStem ?? ''}${round.waitsOn}`
    if (links === undefined || waitKey === undefined) continue
    const keys = circles.get(round.circle) ?? new Map<string, string>()
    circles.set(round.circle, keys.set(round.piece, waitKey))
    rounds.set(round.piece, {
      waitsOn: round.waitsOn,
      through: round.through,
      waitKey,
      links,
      keys,
    })
  }
  return rounds
}

/** Whether a piece's own wait still carries a circle's key, and waits on nothing a piece cannot end. */
function itCarries(links: WaitLinks | undefined, key: string): boolean {
  if (links === undefined || links.waitsOnMore === true) return false
  if (links.line?.key === key) return true
  return (links.waitsOnChildren ?? []).some((child) => links.childKeyStem + child === key)
}

/**
 * Card 589: whether a piece as read now still needs a step's notice. A circle's incident needs its
 * circle still standing or paused, whatever the piece now reads as; any other needs the piece still
 * open and not waiting validly.
 */
export function aStepStillNeedsItsNotice(
  current: ReconciliationPiece | undefined,
  circleKey: string | undefined,
  stands: (row: ReconciliationPiece, waitKey: string) => CircleStands,
): boolean {
  if (current === undefined || current.disposition === 'ended' || current.disposition === 'unknown')
    return false
  if (circleKey !== undefined) return stands(current, circleKey) !== 'broken'
  return current.disposition !== 'waiting'
}

/** Whether two circles hold the same pieces, each by the same key. */
function theSameCircle(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([piece, key]) => b.get(piece) === key)
}

/** Whether two full sweeps judged every circle alike. */
function theSameVerdicts(
  a: ReadonlyMap<string, Verdict>,
  b: ReadonlyMap<string, Verdict>,
): boolean {
  return (
    a.size === b.size &&
    [...a].every(([piece, one]) => {
      const other = b.get(piece)
      return other?.stands === one.stands && other.waitKey === one.waitKey
    })
  )
}

export interface ReconciliationPiece {
  readonly piece: string
  readonly label: string
  readonly holder: string
  readonly waitsFor?: readonly string[]
  readonly waitDeadline?: number
  readonly giver: string | null
  readonly unhandedBrief?: string
  readonly stalledBy?: PieceRow['stalledBy']
  readonly nameOf?: (conversation: string) => string
  readonly stoppedByPerson?: true
  readonly links?: WaitLinks
  readonly disposition: WorkDisposition
  readonly issue: {
    readonly kind: WorkIncidentKind
    readonly since: number
    readonly waitKey?: string
    readonly due?: true
    readonly cause?: TaskStallCause
    readonly other?: string
  } | null
}

export interface ReconciliationReads {
  holders(): readonly string[]
  /** Reads the holders off the writer; the returned step answers them, or `undefined` to read here. */
  prepareHolders?(): Promise<(() => readonly string[] | undefined) | undefined>
  providerFailures?(holders: ReadonlySet<string>): void
  /**
   * Reads a group off the writer. The returned step, run right after the await, settles the group's
   * provider failures and answers its pieces, or answers `undefined` having done neither.
   */
  preparePieces?(
    holders: ReadonlySet<string>,
  ): Promise<(() => readonly ReconciliationPiece[] | undefined) | undefined>
  pieces(holders: ReadonlySet<string>): readonly ReconciliationPiece[]
  receiptsFor?(
    pieces: readonly ReconciliationPiece[],
  ): ReadonlyMap<string, readonly ReconciliationReceipt[]>
  receipts(piece: string): readonly ReconciliationReceipt[]
  keep(owner: string, event: WorkReconciliationEvent): boolean
  progress(receipt: ReconciliationReceipt): ReminderProgress
  deliver(piece: ReconciliationPiece, receipt: ReconciliationReceipt): Promise<boolean>
  id(): string
  now(): number
  /**
   * Card 589: a full sweep judged the circles differently from the sweep before. *Waiting on you*
   * lists a circle only while it stands, and no row says that it moved.
   */
  verdictsMoved?(): void
}

/** A finished reminded turn with no valid disposition, or an observed failed delivery. */
export function unresolved(disposition: WorkDisposition, progress: ReminderProgress): boolean {
  return (
    disposition !== 'ended' &&
    disposition !== 'waiting' &&
    disposition !== 'unknown' &&
    (progress === 'not-delivered' || (disposition === 'unresolved' && progress === 'turn-ended'))
  )
}

/** Whether a due timed wait already told its holder: the same wait's notice was delivered. */
function firedAlready(
  rows: readonly ReconciliationReceipt[],
  issue: NonNullable<ReconciliationPiece['issue']>,
): boolean {
  return (
    issue.due === true &&
    issue.waitKey !== undefined &&
    rows.some(
      (one) =>
        one.due === true &&
        one.waitKey === issue.waitKey &&
        one.step === 'holder' &&
        one.outcome === 'delivered',
    )
  )
}

export function currentIncident(
  receipts: readonly ReconciliationReceipt[],
): readonly ReconciliationReceipt[] {
  const latest = receipts.at(-1)
  if (latest === undefined || latest.step === 'resolved') return []
  return receipts.filter((one) => one.incident === latest.incident)
}

/**
 * When an incident's holder and giver were told of it: the steps whose notice was delivered. A notice
 * handed over and then taken off the queue unsent told nobody.
 */
export function whoWasTold(
  episode: readonly ReconciliationReceipt[],
  delivery: (target: string, messageId: string) => ReminderProgress,
): { holder?: number; giver?: number } {
  const told: { holder?: number; giver?: number } = {}
  for (const receipt of episode) {
    if (receipt.outcome !== 'delivered') continue
    if (receipt.step !== 'holder' && receipt.step !== 'giver') continue
    const lost =
      receipt.target !== undefined &&
      receipt.messageId !== undefined &&
      delivery(receipt.target, receipt.messageId) === 'not-delivered'
    if (!lost) told[receipt.step] = receipt.at
  }
  return told
}

/** A serial ladder; neither a tick nor a restart supplies evidence that a turn has finished. */
export class WorkReconciler {
  private wakeTimer: ReturnType<typeof setTimeout> | undefined
  private wakeDeadline = Infinity
  private running: Promise<void> | null = null
  private pending: Set<string> | undefined | null = null
  private closed = false
  private readonly delivering = new Set<string>()
  private readonly attempted = new Set<string>()
  private readonly watching = new Map<string, Set<string>>()
  /** Card 589: what the last finished full sweep found waiting in a circle; empty after a restart. */
  private circles = new Map<string, Circle>()
  /** Card 589: how the circles the last two full sweeps both found stand, by piece. */
  private judged = new Map<string, Verdict>()

  constructor(private readonly reads: ReconciliationReads) {}

  close(): void {
    this.closed = true
    clearTimeout(this.wakeTimer)
  }

  /**
   * Card 589: how the circle this piece's incident is keyed by stands, as the last full sweep judged
   * it; broken too when the piece as read now no longer carries that key, and paused while its own
   * holder works.
   */
  howItStands(piece: string, waitKey: string, current?: ReconciliationPiece): CircleStands {
    const judged = this.judged.get(piece)
    if (judged?.waitKey !== waitKey) return 'broken'
    if (
      current !== undefined &&
      (current.disposition !== 'waiting' || !itCarries(current.links, waitKey))
    )
      return 'broken'
    // Its own holder at work pauses it at once, before the next sweep judges the circle again.
    return judged.stands === 'standing' && current?.links?.driving === true
      ? 'paused'
      : judged.stands
  }

  /** The sweep already running, excluding future reruns and paced notice deliveries. */
  currentPass(): Promise<void> | null {
    return this.running
  }

  run(holders?: ReadonlySet<string>): Promise<void> {
    if (this.closed || holders?.size === 0) return Promise.resolve()
    if (holders !== undefined) {
      const touched = new Set(holders)
      for (const holder of holders)
        for (const dependent of this.watching.get(holder) ?? []) touched.add(dependent)
      holders = touched
    }
    if (this.running !== null) {
      if (holders === undefined) this.pending = undefined
      else if (this.pending !== undefined) {
        this.pending ??= new Set()
        for (const holder of holders) this.pending.add(holder)
      }
      return this.running
    }
    const work = this.walk(holders)
    this.running = work.finally(() => {
      this.running = null
      const pending = this.pending
      this.pending = null
      if (pending !== null && !this.closed) void this.run(pending).catch(() => undefined)
    })
    return this.running
  }

  private async walk(holders?: ReadonlySet<string>): Promise<void> {
    if (holders === undefined) {
      this.watching.clear()
      const prepared =
        this.reads.prepareHolders === undefined ? undefined : await this.reads.prepareHolders()
      if (this.closed) return
      const all = prepared?.() ?? this.reads.holders()
      const swept: ReconciliationPiece[] = []
      const held: ReconciliationPiece[] = []
      for (let at = 0; at < all.length; at += HOLDERS_READ_AT_ONCE) {
        if (at > 0) await new Promise((resolve) => setImmediate(resolve))
        if (this.closed) return
        const group = new Set(all.slice(at, at + HOLDERS_READ_AT_ONCE))
        swept.push(...(await this.walkHolders(group, held)))
      }
      if (!this.closed) this.settle(this.judgeTheCircles(swept, held), 'judged')
      return
    }
    for (const holder of holders) {
      for (const [target, owners] of this.watching) {
        owners.delete(holder)
        if (owners.size === 0) this.watching.delete(target)
      }
    }
    await this.walkHolders(holders)
  }

  /** Reads and settles one group of holders; answers the pieces as read, for the sweep's circles. */
  private async walkHolders(
    holders: ReadonlySet<string>,
    held?: ReconciliationPiece[],
  ): Promise<readonly ReconciliationPiece[]> {
    const prepared =
      this.reads.preparePieces === undefined ? undefined : await this.reads.preparePieces(holders)
    if (this.closed) return []
    let read = prepared?.()
    if (read === undefined) {
      this.reads.providerFailures?.(holders)
      read = this.reads.pieces(holders)
    }
    const pieces = read.filter(
      (one) => one.disposition !== 'ended' && one.disposition !== 'unknown',
    )
    for (const piece of pieces)
      for (const target of piece.waitsFor ?? []) this.watch(piece.holder, target)
    this.settle(pieces, held)
    return read
  }

  /**
   * Moves each piece along its ladder. ⚑ Card 589: a valid wait on a circle, or with a circle's
   * incident open, is held for the end of a full sweep, the only read that sees every piece; a partial
   * run leaves it as it is.
   */
  private settle(
    pieces: readonly ReconciliationPiece[],
    held?: ReconciliationPiece[] | 'judged',
  ): void {
    if (pieces.length === 0) return
    this.wakeAt(
      pieces.reduce((at, piece) => Math.min(at, piece.waitDeadline ?? Infinity), Infinity),
    )
    const receipts = this.reads.receiptsFor?.(pieces)
    for (const piece of pieces) {
      if (this.closed) return
      let receipt: ReconciliationReceipt | undefined
      let circular: boolean
      let rows: readonly ReconciliationReceipt[] | undefined
      try {
        rows = receipts === undefined ? this.reads.receipts(piece.piece) : receipts.get(piece.piece)
        if (rows === undefined) continue
        const episode = currentIncident(rows)
        receipt = episode.at(-1)
        circular = circleKeyOf(episode) !== undefined
      } catch {
        continue
      }
      if (
        held !== 'judged' &&
        piece.disposition === 'waiting' &&
        (circular || this.circles.has(piece.piece))
      ) {
        held?.push(piece)
        continue
      }
      // A piece that left its circle, read as anything but a wait, ends the circle's incident first.
      if (
        circular &&
        receipt !== undefined &&
        piece.disposition !== 'waiting' &&
        piece.issue?.kind !== 'wait-circular'
      ) {
        if (!this.reads.keep(piece.holder, { ...receipt, step: 'resolved', outcome: 'resolved' }))
          continue
        receipt = undefined
      }
      if (piece.disposition === 'waiting') {
        // A reminder to the holder is judged when its turn ends: stopped on an approval, it is not.
        if (
          receipt !== undefined &&
          !(receipt.step === 'holder' && this.reads.progress(receipt) === 'running')
        )
          this.reads.keep(piece.holder, {
            ...receipt,
            step: 'resolved',
            outcome: 'resolved',
          })
        continue
      }
      if (
        receipt !== undefined &&
        piece.issue?.waitKey !== undefined &&
        receipt.waitKey !== piece.issue.waitKey
      ) {
        if (!this.reads.keep(piece.holder, { ...receipt, step: 'resolved', outcome: 'resolved' }))
          continue
        receipt = undefined
      }
      // A paused circle waits for its holders, whatever became of its last notice.
      if (piece.issue?.kind === 'wait-circular' && piece.disposition === 'working') continue
      if (piece.stoppedByPerson === true) {
        if (receipt?.step !== 'person' && piece.issue !== null)
          this.reads.keep(piece.holder, {
            type: 'work_reconciliation',
            incident: receipt?.incident ?? this.reads.id(),
            piece: piece.piece,
            ...piece.issue,
            step: 'person',
            outcome: 'listed',
          })
        continue
      }
      if (receipt === undefined) {
        if (piece.issue === null || piece.disposition === 'working') continue
        // W1: a timed wait fires once. A closed incident does not fire the same wait again.
        if (firedAlready(rows ?? [], piece.issue)) continue
        receipt = {
          type: 'work_reconciliation',
          incident: this.reads.id(),
          piece: piece.piece,
          ...piece.issue,
          step: 'holder',
          outcome: 'planned',
          target: piece.holder,
          messageId: this.reads.id(),
          at: this.reads.now(),
        }
        if (!this.reads.keep(piece.holder, receipt)) continue
        this.dispatch(piece, receipt)
        continue
      }
      if (receipt.target !== undefined && receipt.step !== 'person')
        this.watch(piece.holder, receipt.target)
      if (receipt.step === 'person' || this.delivering.has(`${receipt.incident}:${receipt.step}`))
        continue
      const progress = receipt.outcome === 'failed' ? 'not-delivered' : this.reads.progress(receipt)
      // Retry a pending plan left by a quit or crash, even if the wall clock went back.
      if (receipt.outcome === 'planned' && progress === 'pending') {
        if (!this.attempted.has(receipt.messageId!)) this.dispatch(piece, receipt)
        continue
      }
      if (!unresolved(piece.disposition, progress)) continue
      if (
        progress === 'not-delivered' &&
        receipt.kind !== 'stopped' &&
        !receipt.kind.startsWith('recovery-')
      )
        receipt = { ...receipt, kind: 'notice-not-delivered' }
      if (receipt.step === 'holder' && piece.giver !== null) {
        const next: ReconciliationReceipt = {
          ...receipt,
          step: 'giver',
          outcome: 'planned',
          target: piece.giver,
          messageId: this.reads.id(),
          at: this.reads.now(),
        }
        if (this.reads.keep(piece.holder, next)) this.dispatch(piece, next)
      } else {
        this.reads.keep(piece.holder, { ...receipt, step: 'person', outcome: 'listed' })
      }
    }
  }

  /** Wake the same pass when the earliest timed wait can change. */
  private wakeAt(at: number): void {
    if (at >= this.wakeDeadline) return
    clearTimeout(this.wakeTimer)
    this.wakeDeadline = at
    this.wakeTimer = setTimeout(
      () => {
        this.wakeDeadline = Infinity
        this.wakeTimer = undefined
        void this.run().catch(() => undefined)
      },
      Math.min(at - this.reads.now(), 2_147_483_647),
    )
    this.wakeTimer.unref?.()
  }

  /**
   * Card 589: at the end of a full sweep, the only read that sees every piece, the circles are judged.
   * A circle the sweep before found, found again unchanged, stands while every holder on it is idle; it
   * is paused while it holds only with a holder at work counted idle. Any other circle is kept for the
   * next sweep to confirm. Answers the held pieces as judged.
   */
  private judgeTheCircles(
    swept: readonly ReconciliationPiece[],
    held: readonly ReconciliationPiece[],
  ): ReconciliationPiece[] {
    const known = new Map(swept.map((one) => [one.piece, one]))
    const idle = roundsIn(known, false)
    const found = new Map<string, Circle>()
    const judged = new Map<string, Verdict>()
    for (const [piece, round] of roundsIn(known, true)) {
      const before = this.circles.get(piece)
      if (before !== undefined && theSameCircle(round.keys, before.keys)) {
        const standing = theSameCircle(idle.get(piece)?.keys ?? new Map(), before.keys)
        judged.set(piece, { stands: standing ? 'standing' : 'paused', waitKey: before.waitKey })
        found.set(piece, before)
        continue
      }
      const fresh = idle.get(piece)
      const other = fresh === undefined ? undefined : known.get(fresh.waitsOn)?.label
      if (fresh === undefined || other === undefined) continue
      const since =
        fresh.through === 'its-wait' && fresh.links.line !== undefined
          ? fresh.links.line.at
          : this.reads.now()
      found.set(piece, { ...fresh, other, since })
    }
    const moved = !theSameVerdicts(this.judged, judged)
    this.circles = found
    this.judged = judged
    if (moved) this.reads.verdictsMoved?.()
    return held.map((one) => {
      const stands = judged.get(one.piece)?.stands
      const circle = found.get(one.piece)
      if (stands === undefined || circle === undefined) return one
      return {
        ...one,
        disposition: stands === 'standing' ? 'unresolved' : 'working',
        issue: {
          kind: 'wait-circular',
          since: circle.since,
          waitKey: circle.waitKey,
          other: circle.other,
        },
      }
    })
  }

  private watch(holder: string, target: string): void {
    const owners = this.watching.get(target) ?? new Set<string>()
    owners.add(holder)
    this.watching.set(target, owners)
  }

  private dispatch(piece: ReconciliationPiece, receipt: ReconciliationReceipt): void {
    const key = `${receipt.incident}:${receipt.step}`
    if (receipt.target !== undefined) this.watch(piece.holder, receipt.target)
    this.delivering.add(key)
    this.attempted.add(receipt.messageId!)
    void this.deliver(piece, receipt)
      .catch(() => undefined)
      .finally(() => {
        this.delivering.delete(key)
        if (!this.closed)
          void this.run(
            new Set([piece.holder, ...(receipt.target === undefined ? [] : [receipt.target])]),
          ).catch(() => undefined)
      })
  }

  private async deliver(piece: ReconciliationPiece, receipt: ReconciliationReceipt): Promise<void> {
    let accepted = false
    try {
      accepted = await this.reads.deliver(piece, receipt)
    } catch {
      /* The failed step is recorded below. */
    }
    // A quit is not an answer: a delivery its owner's close cut short records no outcome, so the
    // next launch finds the step as it was left.
    if (this.closed) return
    const latest = currentIncident(this.reads.receipts(piece.piece)).at(-1)
    if (
      latest?.incident !== receipt.incident ||
      latest.step !== receipt.step ||
      this.reads.keep(piece.holder, { ...receipt, outcome: accepted ? 'delivered' : 'failed' })
    )
      this.attempted.delete(receipt.messageId!)
  }
}
