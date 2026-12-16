/**
 * Whether a card's sentence promises the conversation grant: the provider's own rule for the ask,
 * for this conversation. The card says it allows this and what that rule covers for this
 * conversation, and names the rule where it carries one.
 */
export function saysSessionGrant(sentence) {
  return (
    /\bwhat the provider[’']s rule covers\b/i.test(sentence) &&
    /\bfor this conversation\b/i.test(sentence)
  )
}
