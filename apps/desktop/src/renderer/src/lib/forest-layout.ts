/** What the layout reads of a card: which it is, and what it hangs on. */
export interface PlacedCard {
  readonly row: { readonly conversation: string }
  readonly parent: string | null
}

/** A tree laid out by itself: how high it reaches and how low, column by column, the deepest first. */
interface Outline {
  readonly tops: number[]
  readonly bottoms: number[]
  /** The middle of its first card. */
  readonly middle: number
}

/**
 * Places a forest in columns, one for each generation, from left to right. Cards come with every
 * parent before its children. A parent stands level with the middle of its children, and trees stand
 * below each other as closely as their outlines allow, so a card with nobody beside it leaves the
 * columns to its right to its neighbours.
 */
export function rightwardForest(
  nodes: readonly PlacedCard[],
  heights: ReadonlyMap<string, number>,
  width: number,
  rankGap: number,
  siblingGap: number,
  unmeasuredHeight: number,
): ReadonlyMap<string, { x: number; y: number }> {
  const at = new Map(nodes.map(({ row }, index) => [row.conversation, index]))
  const parents = nodes.map(({ parent }) => (parent === null ? -1 : (at.get(parent) ?? -1)))
  const heightOf = (index: number): number =>
    heights.get(nodes[index]!.row.conversation) ?? unmeasuredHeight
  const children: number[][] = nodes.map(() => [])
  const roots: number[] = []
  parents.forEach((parent, index) => (parent < 0 ? roots : children[parent]!).push(index))

  /** Each card's top in its own tree, and how far that tree is moved down in the one it hangs on. */
  const tops: number[] = nodes.map(() => 0)
  const moved: number[] = nodes.map(() => 0)
  const outlines: (Outline | null)[] = nodes.map(() => null)

  const together = (trees: readonly number[]): Outline => {
    const first = outlines[trees[0]!]!
    let { tops: high, bottoms: low } = first
    let last = first.middle
    for (const tree of trees.slice(1)) {
      const next = outlines[tree]!
      const shared = Math.min(low.length, next.tops.length)
      let down = -Infinity
      for (let column = 1; column <= shared; column++)
        down = Math.max(down, low.at(-column)! + siblingGap - next.tops.at(-column)!)
      moved[tree] = down
      last = next.middle + down
      if (next.tops.length > high.length)
        high = [
          ...next.tops.slice(0, next.tops.length - high.length).map((top) => top + down),
          ...high,
        ]
      const lower = next.bottoms.map((bottom) => bottom + down)
      low = [...low.slice(0, low.length - shared), ...lower.slice(lower.length - shared)]
      if (lower.length > shared) low = lower
    }
    return { tops: high, bottoms: low, middle: (first.middle + last) / 2 }
  }

  for (let index = nodes.length - 1; index >= 0; index--) {
    const height = heightOf(index)
    const under = children[index]!.length === 0 ? null : together(children[index]!)
    const top = under === null ? 0 : under.middle - height / 2
    tops[index] = top
    const high = under?.tops ?? []
    const low = under?.bottoms ?? []
    high.push(top)
    low.push(top + height)
    outlines[index] = { tops: high, bottoms: low, middle: top + height / 2 }
  }
  if (roots.length > 0) together(roots)

  const columns: number[] = []
  let highest = Infinity
  nodes.forEach((_, index) => {
    const parent = parents[index]!
    columns.push(parent < 0 ? 0 : columns[parent]! + 1)
    if (parent >= 0) moved[index]! += moved[parent]!
    tops[index]! += moved[index]!
    highest = Math.min(highest, tops[index]!)
  })
  return new Map(
    nodes.map(({ row }, index) => [
      row.conversation,
      { x: columns[index]! * (width + rankGap), y: tops[index]! - highest },
    ]),
  )
}
