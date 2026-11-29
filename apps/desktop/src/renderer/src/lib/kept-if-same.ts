import { toRaw } from 'vue'

/**
 * The last answer itself when a new read holds the same data, else the new one. A ref given the
 * same raw object wakes nothing that reads it, so an unchanged periodic read redraws nothing.
 * `stamp` names a top-level field (such as `readAt`) left out of the compare; the kept answer
 * keeps its older stamp.
 */
export function keptIfSame<T>(
  last: T | null | undefined,
  next: T,
  stamp?: keyof NonNullable<T> & string,
): T {
  const was = last === null || last === undefined ? null : toRaw(last)
  return was !== null && sameData(was, next, stamp) ? was : next
}

/**
 * Plain data compared by value: arrays in order, objects by the same fields, maps by the same
 * entries. A loop rather than `Object.keys(...).every`, which allocated per row and cost more than
 * it saved on a 43,000-row files read.
 */
export function sameData(was: unknown, now: unknown, stamp?: string): boolean {
  if (was === now) return true
  if (typeof was !== 'object' || typeof now !== 'object' || was === null || now === null)
    return false
  if (Array.isArray(was)) {
    if (!Array.isArray(now) || was.length !== now.length) return false
    for (let at = 0; at < was.length; at += 1) {
      const item: unknown = was[at]
      if (item !== now[at] && (typeof item !== 'object' || !sameData(item, now[at]))) return false
    }
    return true
  }
  if (was instanceof Map) {
    if (!(now instanceof Map) || was.size !== now.size) return false
    for (const [key, value] of was) {
      if (!now.has(key) || !sameData(value, now.get(key))) return false
    }
    return true
  }
  if (Array.isArray(now) || now instanceof Map) return false
  const a = was as Record<string, unknown>
  const b = now as Record<string, unknown>
  let fields = 0
  // Equal values are skipped inline: a call per field doubled the cost on a 43,000-row files read.
  for (const key in a) {
    fields += 1
    const field = a[key]
    if (field === b[key]) {
      if (field === undefined && !(key in b)) return false
      continue
    }
    if (key !== stamp && (typeof field !== 'object' || !sameData(field, b[key]))) return false
  }
  return fields === Object.keys(b).length
}
