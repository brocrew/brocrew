import type { SessionSnapshot } from '../db/session-store-parts/session-store-rows'

/** A bundle's conversation, as the import takes it in. */
interface BundleTakenIn {
  readonly provider: SessionSnapshot['session']['provider']
  readonly providerSessionId: string
  readonly sourceIds: readonly string[]
  readonly ledger: SessionSnapshot['ledger']
}

/** What the import asks of the app around it; each is read only when the import needs it. */
interface BundleImportTerms {
  /** The conversation the bundle becomes when no conversation holds its provider ref yet. */
  asNew(): SessionSnapshot
}

/** A bundle brought in, as one awaited command (card 327). */
export interface BundleImports {
  /**
   * Its sources join the conversation that holds its provider ref, or it becomes a new one. The
   * look and the write are one command, so two imports of one bundle make one conversation.
   */
  takeIn(
    bundle: BundleTakenIn,
    terms: BundleImportTerms,
  ): Promise<{ readonly sessionId: string; readonly already: boolean }>
}
