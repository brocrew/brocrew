/** How many successors a chain is followed through before it is taken to end where it stands. */
const HOPS_FOLLOWED = 64

/**
 * Which conversation took each replaced conversation's place. A map, written the way a map is; it
 * also keeps the other direction (each conversation's direct predecessors) in step with every
 * write, so the conversations that stand behind one are found without a walk of every entry.
 */
export class ReplacedConversations extends Map<string, string> {
  private readonly predecessors = new Map<string, Set<string>>()
  /** Where each key sits in this map's order, which is the order a walk of the map gives. */
  private readonly place = new Map<string, number>()
  private placed = 0

  override set(old: string, now: string): this {
    const before = super.get(old)
    if (before === undefined) this.place.set(old, this.placed++)
    else this.unlink(old, before)
    super.set(old, now)
    let behind = this.predecessors.get(now)
    if (behind === undefined) this.predecessors.set(now, (behind = new Set()))
    behind.add(old)
    return this
  }

  override delete(old: string): boolean {
    const before = super.get(old)
    if (before !== undefined) {
      this.unlink(old, before)
      this.place.delete(old)
    }
    return super.delete(old)
  }

  override clear(): void {
    super.clear()
    this.predecessors.clear()
    this.place.clear()
  }

  /**
   * Every conversation whose walk, followed at most {@link HOPS_FOLLOWED} hops, ends at `id`, in this
   * map's order, not counting `id`: what a walk of every key would find, without the walk.
   * A conversation that nothing replaced stands behind everything that reaches it within the limit;
   * one that was itself replaced only stands behind what reaches it at exactly the limit.
   */
  standingBehind(id: string): readonly string[] {
    const found = new Set<string>()
    const terminal = !this.has(id)
    let level: readonly string[] = [id]
    for (let hops = 1; hops <= HOPS_FOLLOWED && level.length > 0; hops += 1) {
      const next: string[] = []
      for (const one of level) for (const old of this.predecessors.get(one) ?? []) next.push(old)
      if (terminal || hops === HOPS_FOLLOWED) for (const old of next) found.add(old)
      level = next
    }
    found.delete(id)
    return [...found].sort((one, other) => this.place.get(one)! - this.place.get(other)!)
  }

  private unlink(old: string, was: string): void {
    const behind = this.predecessors.get(was)
    behind?.delete(old)
    if (behind?.size === 0) this.predecessors.delete(was)
  }
}
