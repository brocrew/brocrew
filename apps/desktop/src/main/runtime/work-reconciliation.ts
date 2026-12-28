import type { PieceRow, TaskStallCause } from '../../shared/task-contracts'
import type {
  ReconciliationReceipt,
  WorkReconciliationEvent,
} from '../../shared/reconciliation-contracts'
import type { WorkIncidentKind } from '../../shared/work-incidents'
import { circularWaits, type SweptPiece } from './circular-waits'

export const WORK_RECONCILIATION_MS = 60_000

/** A full sweep yields to other work between groups of this many holders. */
const HOLDERS_READ_AT_ONCE = 100

export type ReminderProgress = 'pending' | 'running' | 'turn-ended' | 'not-delivered'
export type WorkDisposition = 'working' | 'waiting' | 'ended' | 'unresolved' | 'unknown'

/** How a validly waiting piece waits on other pieces, and the key each link stands on. */
interface WaitLinks extends Omit<SweptPiece, 'piece' | 'waiting'> {
  /** Its marked wait's key and when it was set, when the wait names a piece. */
  readonly line?: { readonly key: string; readonly at: number }
  /** A link to one of its children is keyed by this, then the child. */
  readonly childKeyStem: string
}

export function circleKeyOf(episode: readonly ReconciliationReceipt[]): string | undefined {
  return episode.some((one) => one.kind === 'wait-circular') ? episode.at(-1)?.waitKey : undefined
}

type Known = Pick<ReconciliationPiece, 'piece' | 'label' | 'disposition' | 'links'>

/** How a circle the last full sweep found stands now: as found, paused while a holder works, or not. */
export type CircleStands = 'standing' | 'paused' | 'broken'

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
 * An ended or unread piece needs no notice. A circle's incident needs its circle not broken;
 * any other needs the piece not waiting.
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

function theSameCircle(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([piece, key]) => b.get(piece) === key)
}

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
  scheduledWork?(): number | null
  /** Reads the holders off the writer; the returned step answers them, or `undefined` to read here. */
  prepareHolders?(): Promise<(() => readonly string[] | undefined) | undefined>
  providerFailures?(holders: ReadonlySet<string>): void
  /**
   * The returned step runs right after the await. An unavailable or overtaken answer is asked
   * once more, then left to the next pass; it is never replaced by a full read here. With
   * `partly`, a reply that writes overtook still answers what they left alone.
   */
  preparePieces?(
    holders: ReadonlySet<string>,
    partly?: true,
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
   * *Waiting on you* lists a circle only while it stands.
   */
  verdictsMoved?(): void
}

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
 * When the holder and giver were told: delivered steps, skipping any whose queued notice
 * now reads as not delivered.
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
  private scheduledDeadline = Infinity
  private armedFor = Infinity
  private running: Promise<void> | null = null
  private pending: Set<string> | undefined | null = null
  private closed = false
  private readonly delivering = new Set<string>()
  private readonly attempted = new Set<string>()
  private readonly watching = new Map<string, Set<string>>()
  /** What the last finished full sweep found waiting in a circle; empty after a restart. */
  private circles = new Map<string, Circle>()
  /** How the circles the last two full sweeps both found stand, by piece. */
  private judged = new Map<string, Verdict>()

  constructor(private readonly reads: ReconciliationReads) {}

  close(): void {
    this.closed = true
    clearTimeout(this.wakeTimer)
  }

  checkScheduledWork(): void {
    if (this.closed || this.reads.scheduledWork === undefined) return
    try {
      this.scheduledDeadline = this.reads.scheduledWork() ?? Infinity
    } catch (error) {
      this.scheduledDeadline = Infinity
      console.warn('Could not read scheduled work:', error)
    }
    this.armWake()
  }

  /**
   * Broken unless the last full sweep judged this key and, when `current` is given, it still
   * waits carrying that key.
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

  /** The running pass alone: not the rerun it queues, nor the notice deliveries it starts. */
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
      this.checkScheduledWork()
      const prepared =
        this.reads.prepareHolders === undefined ? undefined : await this.reads.prepareHolders()
      if (this.closed) return
      const all = prepared?.() ?? this.reads.holders()
      const swept: ReconciliationPiece[] = []
      const held: ReconciliationPiece[] = []
      let complete = true
      for (let at = 0; at < all.length; at += HOLDERS_READ_AT_ONCE) {
        if (at > 0) await new Promise((resolve) => setImmediate(resolve))
        if (this.closed) return
        const group = new Set(all.slice(at, at + HOLDERS_READ_AT_ONCE))
        const read = await this.walkHolders(group, held)
        if (read === undefined) complete = false
        else swept.push(...read)
      }
      if (!this.closed && complete) {
        const present = new Set(all)
        this.forgetWatches(
          new Set(
            [...this.watching.values()]
              .flatMap((owners) => [...owners])
              .filter((owner) => !present.has(owner)),
          ),
        )
        this.settle(this.judgeTheCircles(swept, held), 'judged')
      }
      return
    }
    await this.walkHolders(holders)
  }

  /** Reads and settles one group of holders; answers the pieces as read, for the sweep's circles. */
  private async walkHolders(
    holders: ReadonlySet<string>,
    held?: ReconciliationPiece[],
  ): Promise<readonly ReconciliationPiece[] | undefined> {
    const prepared =
      this.reads.preparePieces === undefined ? undefined : await this.reads.preparePieces(holders)
    if (this.closed) return []
    let read = prepared?.()
    // Missing or overtaken worker facts get one more preparation, then the next pass.
    if (read === undefined && this.reads.preparePieces !== undefined) {
      const again = await this.reads.preparePieces?.(holders, true)
      if (this.closed) return []
      read = again?.()
    }
    if (read === undefined) {
      if (this.reads.preparePieces !== undefined) return undefined
      this.reads.providerFailures?.(holders)
      read = this.reads.pieces(holders)
    }
    this.invalidateDisprovedCircles(read)
    this.forgetWatches(holders)
    const pieces = read.filter(
      (one) => one.disposition !== 'ended' && one.disposition !== 'unknown',
    )
    for (const piece of pieces)
      for (const target of piece.waitsFor ?? []) this.watch(piece.holder, target)
    this.settle(pieces, held)
    return read
  }

  private invalidateDisprovedCircles(read: readonly ReconciliationPiece[]): void {
    let moved = false
    for (const current of read) {
      const circle = this.circles.get(current.piece)
      if (circle === undefined || current.disposition === 'unknown') continue
      const sameLink =
        circle.through === 'its-wait'
          ? current.links?.waitsOnPiece === circle.waitsOn
          : current.links?.waitsOnChildren?.includes(circle.waitsOn)
      if (sameLink && itCarries(current.links, circle.waitKey)) continue
      for (const member of circle.keys.keys()) if (this.judged.delete(member)) moved = true
    }
    if (moved) this.reads.verdictsMoved?.()
  }

  private forgetWatches(holders: ReadonlySet<string>): void {
    for (const [target, owners] of this.watching) {
      for (const holder of holders) owners.delete(holder)
      if (owners.size === 0) this.watching.delete(target)
    }
  }

  /**
   * A waiting piece on a known circle, or with a circle's incident open, waits for the end of
   * a full sweep, the only read that sees every piece; a partial run skips it.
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
        // While the holder's reminder turn is still running, the incident stays open.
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
      // Retry a plan still pending that this process has not tried, such as one a quit left.
      if (receipt.outcome === 'planned' && progress === 'pending') {
        if (!this.attempted.has(receipt.messageId!)) this.dispatch(piece, receipt)
        continue
      }
      if (!unresolved(piece.disposition, progress)) continue
      // A quit can leave only the plan. Keep the missing holder outcome before telling the giver.
      if (
        receipt.step === 'holder' &&
        piece.giver !== null &&
        receipt.outcome === 'planned' &&
        progress === 'not-delivered' &&
        !this.reads.keep(piece.holder, { ...receipt, outcome: 'failed' })
      )
        continue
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

  private wakeAt(at: number): void {
    if (at >= this.wakeDeadline) return
    this.wakeDeadline = at
    this.armWake()
  }

  private armWake(): void {
    const at = Math.min(this.wakeDeadline, this.scheduledDeadline)
    if (this.armedFor === at) return
    clearTimeout(this.wakeTimer)
    this.armedFor = at
    if (at === Infinity) return
    this.wakeTimer = setTimeout(
      () => {
        this.wakeTimer = undefined
        this.armedFor = Infinity
        const now = this.reads.now()
        if (this.scheduledDeadline <= now) this.checkScheduledWork()
        if (this.wakeDeadline <= now) {
          this.wakeDeadline = Infinity
          void this.run().catch(() => undefined)
        }
        this.armWake()
      },
      Math.max(1, Math.min(at - this.reads.now(), 2_147_483_647)),
    )
    this.wakeTimer.unref?.()
  }

  /**
   * Only a full sweep sees every piece. A circle the sweep before found, found again
   * unchanged, stands while every holder on it is idle and is paused otherwise. A new circle
   * is kept unjudged only when it holds with every holder idle.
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
      /* Counted as not accepted. */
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
