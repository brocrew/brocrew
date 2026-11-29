export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Any object, arrays included. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** An object that is not an array. Kept apart from `isRecord`, which lets arrays through. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && !Array.isArray(value)
}

export function readField(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined
}

export function readString(value: unknown, key: string): string {
  if (isRecord(value) && typeof value[key] === 'string') return value[key]
  return ''
}

export function readOptionalString(value: unknown, key: string): string | undefined {
  return readString(value, key) || undefined
}

/** A finite number at `key`, or undefined: absence stays absence rather than becoming a zero. */
export function readNumber(value: unknown, key: string): number | undefined {
  const found = readField(value, key)
  return typeof found === 'number' && Number.isFinite(found) ? found : undefined
}

/** Keep `max` characters and then add an ellipsis, so a cut string is `max + 1` long. */
export function truncate(text: string, max = 200): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Keep `max` characters, ellipsis included. */
export function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

// Filter malformed provider entries rather than displaying coerced objects; no usable entries means no report.
export function readStringArray(value: unknown, key: string): readonly string[] | undefined {
  if (!isRecord(value)) return undefined
  const raw = value[key]
  if (!Array.isArray(raw)) return undefined
  const items = raw.filter((entry): entry is string => typeof entry === 'string' && entry !== '')
  return items.length > 0 ? items : undefined
}

// Preserve id type: numeric 1 and string "1" are distinct requests throughout the lifecycle.
export function requestKey(id: string | number): string {
  return `${typeof id}:${id}`
}

// Only numeric ids can participate in the session's monotonic retired-id floor.
export function numericIdFromKey(key: string): number | null {
  if (!key.startsWith('number:')) return null
  const value = Number(key.slice('number:'.length))
  return Number.isFinite(value) ? value : null
}
