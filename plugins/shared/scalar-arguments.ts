export function stringArgError(
  key: string,
  p: { minLength?: number; maxLength?: number },
  v: unknown,
  { minimumFirst = false } = {},
): string | null {
  if (typeof v !== 'string') return `"${key}" must be a string`
  const belowMinimum = () =>
    p.minLength !== undefined && v.length < p.minLength
      ? `"${key}" must be at least ${p.minLength} characters`
      : null
  const aboveMaximum = () =>
    p.maxLength !== undefined && v.length > p.maxLength
      ? `"${key}" must be at most ${p.maxLength} characters`
      : null
  return minimumFirst ? (belowMinimum() ?? aboveMaximum()) : (aboveMaximum() ?? belowMinimum())
}

export function numberArgError(
  key: string,
  p: { type: 'number' | 'integer'; minimum?: number; maximum?: number },
  v: unknown,
  invalidType?: () => string,
): string | null {
  if (typeof v !== 'number' || !Number.isFinite(v))
    return `"${key}" must be ${invalidType?.() ?? 'a number'}`
  if (p.type === 'integer' && !Number.isInteger(v))
    return `"${key}" must be ${invalidType?.() ?? 'a whole number'}`
  if (p.minimum !== undefined && v < p.minimum) return `"${key}" must be at least ${p.minimum}`
  if (p.maximum !== undefined && v > p.maximum) return `"${key}" must be at most ${p.maximum}`
  return null
}
