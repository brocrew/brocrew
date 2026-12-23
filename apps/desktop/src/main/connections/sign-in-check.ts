import type { AuthState } from '@brobot2/runtime'

/**
 * What a check of the program's login says once a refusal remembered of that login is weighed. A
 * check ends the refusal it began under, unless the provider says a check cannot; one remembered
 * and not ended makes a usable login stale. Where no check can end it, neither does one that could
 * not say. An answer about some other login is left as it came.
 */
export function weighedSignInCheck(
  result: AuthState,
  check: {
    readonly reached: boolean
    readonly probe: boolean
    readonly remembers?: { readonly says: string; readonly aCheckEndsIt?: boolean }
    /** The refusal remembered when the check began, and the one remembered now. */
    readonly before: object | undefined
    readonly now: object | undefined
  },
): { readonly auth: AuthState; readonly endsTheRefusal: boolean } {
  const asItCame = { auth: result, endsTheRefusal: false }
  const refusalHolds =
    result.state === 'usable'
      ? result.notTheProgramLogin !== true
      : result.state === 'unknown' && check.remembers?.aCheckEndsIt === false
  if (!refusalHolds || !check.reached) return asItCame
  if (
    check.probe &&
    check.remembers?.aCheckEndsIt !== false &&
    check.before !== undefined &&
    check.now === check.before
  )
    return { auth: result, endsTheRefusal: true }
  return check.now !== undefined && check.remembers !== undefined
    ? { auth: { state: 'stale', reason: check.remembers.says }, endsTheRefusal: false }
    : asItCame
}
