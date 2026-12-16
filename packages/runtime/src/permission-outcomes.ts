/**
 * The answers a permission request can get, and which of them refuse. No dependencies, so the
 * window draws the card from the same table the adapters build and resolve offers from.
 */
export const PERMISSION_OUTCOMES = [
  'allow',
  'allow_for_session',
  'allow_all_for_session',
  'allow_always',
  'deny',
  'cancel',
] as const
export type PermissionOutcome = (typeof PERMISSION_OUTCOMES)[number]

export const OUTCOME_SENSE: Readonly<Record<PermissionOutcome, 'allows' | 'refuses'>> = {
  allow: 'allows',
  allow_for_session: 'allows',
  allow_all_for_session: 'allows',
  allow_always: 'allows',
  deny: 'refuses',
  cancel: 'refuses',
}
