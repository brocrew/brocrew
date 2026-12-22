/** Drops a map's oldest entries until `max` are left: a Map iterates in insertion order. */
export function keepNewest(map: Map<string, unknown>, max: number): void {
  for (const key of map.keys()) {
    if (map.size <= max) return
    map.delete(key)
  }
}
