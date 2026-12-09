/**
 * ⛔ **What the composer says when it cannot send.**
 *
 * The host stays the authority on every send: a refusal this window did not predict reaches the
 * person in words, with the message handed back.
 */

/**
 * ⛔ **What the composer says when the machine sign-in has moved on.**
 *
 * ## The sentence
 *
 * ⚠️ **Not the host's exception text, and not the bar's.** A main-process error forwarded verbatim
 * is not words for a person; and copying the bar would render one refusal twice, since the bar is
 * on screen at the same time by construction — this is only ever set while `signInSuperseded` is
 * true, which is the bar's own `v-if`.
 *
 * So the division of labour is the one the launcher's folder refusal uses, and the words follow it:
 * the BAR says what happened, what reopening costs and carries the button; this says why the
 * control under your pointer is dark and points at that button. Two sentences about one state,
 * neither of them a copy of the other.
 *
 * ⚑ **It names a remedy that is guaranteed to be on screen**: a disabled control must say what
 * would let it, and the thing it names must be reachable. `send-gate.dom.test.ts` asserts the
 * Reopen button is rendered wherever this sentence is.
 */
export const SIGN_IN_SUPERSEDED_BLOCK = 'Sign-in changed. Reopen above.'

/** What the composer says while a server conversation's link is down. */
export const DISCONNECTED_BLOCK = 'Check again before sending.'

/**
 * ⛔ **What the composer says while this conversation is being closed.**
 *
 * ⚑ **The same gap as the sign-in one, one fact over.** The pane reads `record.phase` — it feeds
 * the header plate, which draws **closing** — and Send must not stay lit beside it. The window is
 * not a flicker: `close()` marks the phase before the IPC call, and teardown drains and archives
 * behind it.
 *
 * ⚠️ **It names no remedy, and that is correct rather than a shortfall.** A disabled control is only
 * honest when the later is reachable — and here there is genuinely no later for THIS conversation's
 * composer: it is going away, by a gesture the user just made. So the sentence says what is
 * happening and where the words will be instead, which is the only true thing to say. ⚑ **D-017b ·
 * and it names no process fact** (`05` rule 5): the close is a change the conversation is taking
 * up, and a message after it continues the conversation.
 */
export const CLOSING_BLOCK = 'Applying the change. Your draft stays.'
