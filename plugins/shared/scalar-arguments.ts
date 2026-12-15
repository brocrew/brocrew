export function stringArgError(
  key: string,
  p: { minLength?: number; maxLength?: number },
  v: unknown,
): string | null {
  if (typeof v !== 'string') return `"${key}" must be a string`
  if (p.maxLength !== undefined && v.length > p.maxLength)
    return `"${key}" must be at most ${p.maxLength} characters`
  if (p.minLength !== undefined && v.length < p.minLength)
    return `"${key}" must be at least ${p.minLength} characters`
  return null
}

export function numberArgError(
  key: string,
  p: { type: 'number' | 'integer'; minimum?: number; maximum?: number },
  v: unknown,
  invalidType = 'a number',
): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return `"${key}" must be ${invalidType}`
  if (p.type === 'integer' && !Number.isInteger(v)) return `"${key}" must be a whole number`
  if (p.minimum !== undefined && v < p.minimum) return `"${key}" must be at least ${p.minimum}`
  if (p.maximum !== undefined && v > p.maximum) return `"${key}" must be at most ${p.maximum}`
  return null
}
