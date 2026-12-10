/**
 * Process-wide claims on what a credential gesture takes (an OAuth callback port, a
 * credential home). Shared by every RuntimeHost in this process and gone when it ends.
 * Another process using the same port is not seen.
 */

interface HeldResource {
  /**
   * What the caller names in its refusal: a profile id for the OAuth port, a gesture for a
   * credential home. The wording stays with the caller.
   */
  readonly holder: string
  /** Identity, so a release can prove it is releasing its own claim and not its successor's. */
  readonly token: object
}

const held = new Map<string, HeldResource>()

/** The holder releases it on every path. */
export interface ResourceClaim {
  readonly key: string
  /**
   * `after` settles when the claimed work has really ended (the provider teardown, not a
   * bounded wait on it); the key stays held until then. The first call decides, so an
   * outer release cannot shorten one that waits.
   */
  release(after?: Promise<unknown>): void
}

export type ResourceClaimResult =
  | { readonly ok: true; readonly claim: ResourceClaim }
  | { readonly ok: false; readonly holder: string }

/** Synchronous, so nothing runs between the check and the claim. */
export function claimResource(key: string, holder: string): ResourceClaimResult {
  const already = held.get(key)
  if (already !== undefined) return { ok: false, holder: already.holder }
  const token = {}
  held.set(key, { holder, token })
  let released = false
  const drop = (): void => {
    if (held.get(key)?.token === token) held.delete(key)
  }
  return {
    ok: true,
    claim: {
      key,
      release(after) {
        if (released) return
        released = true
        if (after === undefined) {
          drop()
          return
        }
        // Dropped on rejection too, or a failed teardown would hold the key for the life of the
        // app.
        void Promise.resolve(after).then(drop, drop)
      },
    },
  }
}
