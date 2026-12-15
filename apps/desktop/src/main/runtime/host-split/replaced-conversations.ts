/** How many successors a chain is followed through before it is taken to end where it stands. */
const HOPS_FOLLOWED = 64

/**
 * Which conversation took each replaced conversation's place. A map that also says where a chain of
 * successors ends, and which conversations end at one: found from an index built over the keys when
 * asked after a change, not by walking every key at each ask.
 */
export class ReplacedConversations extends Map<string, string> {
  private behind: Map<string, string[]> | undefined

  override set(old: string, now: string): this {
    this.behind = undefined
    return super.set(old, now)
  }

  override delete(old: string): boolean {
    this.behind = undefined
    return super.delete(old)
  }

  override clear(): void {
    this.behind = undefined
    super.clear()
  }

  /** Where `id`'s chain of successors ends, followed at most {@link HOPS_FOLLOWED} hops. */
  inItsPlace(id: string): string {
    let now = id
    for (let hops = 0; hops < HOPS_FOLLOWED; hops += 1) {
      const next = this.get(now)
      if (next === undefined) return now
      now = next
    }
    return now
  }

  /** Every other conversation whose chain ends at `id`, in this map's order. */
  standingBehind(id: string): readonly string[] {
    if (this.behind === undefined) {
      this.behind = new Map()
      for (const old of this.keys()) {
        const end = this.inItsPlace(old)
        if (end === old) continue
        const group = this.behind.get(end)
        if (group === undefined) this.behind.set(end, [old])
        else group.push(old)
      }
    }
    return this.behind.get(id) ?? []
  }
}
