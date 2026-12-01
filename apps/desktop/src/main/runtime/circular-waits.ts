import { graphlib } from '@dagrejs/dagre'

/** One piece as a complete sweep of the work check read it, and what ties its wait to others. */
export interface SweptPiece {
  readonly piece: string
  /** The sweep reads it as a valid wait. */
  readonly waiting: boolean
  /** Its holder is working on it now, or something is on its way to its holder. */
  readonly driving: boolean
  /** The open piece its marked wait names. */
  readonly waitsOnPiece?: string
  /** When a piece it gave out holds it: every piece it gave out that is still open. */
  readonly waitsOnChildren?: readonly string[]
  /** It also waits on something no piece ends: a person, an answer, a time, or a job. */
  readonly waitsOnMore?: boolean
}

interface Link {
  readonly to: string
  readonly through: 'its-wait' | 'its-child'
}

/** A piece on a circle of waits, the next piece round that circle, and which circle it is on. */
interface CircularWait {
  readonly piece: string
  readonly waitsOn: string
  readonly through: Link['through']
  /** Pieces on the same circle share it; it numbers the circles of one call only. */
  readonly circle: number
}

/**
 * Card 589: the pieces of one complete sweep that wait on each other in a circle, in the sweep's
 * order. A piece is stuck when it validly waits, its holder is not working on it, nothing but other
 * pieces can end its wait, and every piece that can is stuck too. A stuck piece whose links lead back
 * to it is on a circle; a piece that only waits on a circle from outside it is not. A link to a piece
 * the sweep did not read makes no claim.
 */
export function circularWaits(swept: readonly SweptPiece[]): CircularWait[] {
  const stuck = new Map<string, readonly Link[]>()
  for (const one of swept) {
    if (!one.waiting || one.driving || one.waitsOnMore === true) continue
    if (one.waitsOnChildren?.length === 0) continue
    const links: Link[] = (one.waitsOnChildren ?? []).map((to) => ({ to, through: 'its-child' }))
    if (one.waitsOnPiece !== undefined) links.unshift({ to: one.waitsOnPiece, through: 'its-wait' })
    if (links.length > 0) stuck.set(one.piece, links)
  }
  // A piece with a link to one that is not stuck can still be woken by it.
  let changed = true
  while (changed) {
    changed = false
    for (const [piece, links] of stuck) {
      if (links.every((link) => stuck.has(link.to))) continue
      stuck.delete(piece)
      changed = true
    }
  }
  const graph = new graphlib.Graph()
  for (const [piece, links] of stuck) for (const link of links) graph.setEdge(piece, link.to)
  const circleOf = new Map<string, number>()
  graphlib.alg.tarjan(graph).forEach((members, circle) => {
    if (members.length > 1) for (const piece of members) circleOf.set(piece, circle)
  })
  return swept.flatMap((one) => {
    const circle = circleOf.get(one.piece)
    const round = stuck.get(one.piece)?.find((link) => circleOf.get(link.to) === circle)
    return circle === undefined || round === undefined
      ? []
      : [{ piece: one.piece, waitsOn: round.to, through: round.through, circle }]
  })
}
