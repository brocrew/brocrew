/**
 * Words no factory text may contain; tests check composed texts for them. Words,
 * not sentences, so a rephrasing is caught too. A person's own instructions may use them.
 */
export const NOT_IN_THE_FACTORY_TEXT = [
  /** A limit is a number; stated in a template it drifts from the constant it copies. */
  'summary limit',
  /**
   * The app cannot tell whether an agent's silence was a failure, so the text must
   * not say it is recorded as one.
   */
  'recorded as a failure',
  /**
   * A person's own working rule, not a product rule: factory text must hold for any
   * kind of agent.
   */
  'merge',
  /** Out for the same reason as `merge`. */
  'production',
  /**
   * Claiming a person is watching is false in automatic approval mode, and an agent
   * told so may act more freely. NO_TEXT_PROMISES_A_WATCHER covers other wordings.
   */
  'supervising',
  /**
   * Reject factory text that forbids agents from writing outside app-created folders. Agents can use other folders, so this phrase must not reintroduce that restriction through a paraphrase.
   */
  'belongs to somebody else',
] as const
