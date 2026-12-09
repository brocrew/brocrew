/**
 * Version of the importers that derived a ledger, stored with it so derivedStateOf can mark
 * older ledgers 'stale'. Bump it when re-deriving the same provider file would produce a
 * different ledger.
 */
export const NORMALIZER_VERSION = 7

/**
 * Stands in for a ledger's version when none has been recorded. It is lower than any real
 * version.
 */
export const PRE_CONTRACT_NORMALIZER_VERSION = 0
