/** Every string `code` from `error` itself down its `cause` chain, in order, at most ten deep. */
export function codesFrom(error: unknown): string[] {
  const codes: string[] = []
  let at: unknown = error
  for (let depth = 0; depth < 10 && at !== undefined && at !== null; depth++) {
    const code = (at as { code?: unknown }).code
    if (typeof code === 'string') codes.push(code)
    at = (at as { cause?: unknown }).cause
  }
  return codes
}
