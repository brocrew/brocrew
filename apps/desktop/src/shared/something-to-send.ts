/**
 * ⛔ **Is there anything to send? — the ONE rule, held by the composer AND by the wire** (221 §1).
 *
 * ## What went wrong
 *
 * `216` decided an attachment-only message is a real thing to send — *"here, look at this"* — and
 * every layer implemented it: `canSend` lit the button, the renderer store let it through,
 * `RuntimeHost.send` composed it, and `messageWithHandedPaths` has a branch for exactly the no-words
 * case. ⚠️ **One line in the middle did not.** `runtimeCommandSchema` held `text` to
 * `z.string().min(1)`, written in `077` — *"an empty message is no more sendable for having
 * waited"* — when a message could only BE words. `220` dropped a file on the launcher, typed
 * nothing, pressed the bright enabled Send, and got `Too small: expected string to have >=1
 * characters` with no turn and an empty conversation row: **the adoption blocker, in one gesture.**
 *
 * ## Why it is a function here rather than a `min(1)` there
 *
 * ⛔ **`169` §1's lesson, applied before the drift instead of after it.** That dispatch is about
 * what happens when one rule is spelled in two places; this rule was spelled in two places and they
 * disagreed for two dispatches. The composer decides whether to LIGHT the button and the wire
 * decides whether to ACCEPT the command, and those must be the same question or the app offers a
 * control that cannot act (`106`). Both call this.
 *
 * ⚠️ **`trim()`, and that is a TIGHTENING as well as a loosening.** `min(1)` counted characters, so
 * a message of nothing but spaces crossed the wire and started a turn — `077`'s own sentence was
 * never actually enforced, only its letter. The renderer never sent one (the store's own early-out
 * trims), but the wire is not the renderer's to trust.
 */
export function hasSomethingToSend(text: string, attached: number): boolean {
  return text.trim() !== '' || attached > 0
}

/**
 * What the wire says when a command arrives with neither (221 §1/§3).
 *
 * ⚑ **A sentence, because it can reach a screen.** A refused command comes back as an ordinary
 * `Error` through `ipcMain.handle`, and the surfaces that make these commands put its message in
 * front of a person — `session-store`'s `forSession` writes `readableError(cause)` onto the record,
 * which the pane renders as `data-cy="session-error"`. So a zod default here is a library talking to
 * a person: `169` §1 / `118`, the reason is a sentence. Declared beside the predicate so the rule
 * and its words cannot part company.
 */
export const NOTHING_TO_SEND =
  'that message has no words and nothing attached, so there is nothing to send'

/**
 * **What the BUTTON says while there is nothing to send yet** (223, from `221` §7's named gap).
 *
 * ⛔ **The same rule as {@link NOTHING_TO_SEND}, in the other register, and the difference is not
 * cosmetic.** That one is a refusal: a message was attempted and the wire would not take it, so it
 * speaks in the past tense about a thing that happened. This one is on a control that has not been
 * pressed and cannot be — `169`'s rule that a dark button says why, and `118`'s test that it may
 * only be dark when there genuinely IS a later. Reusing the refusal's words here would put *"that
 * message"* on a launcher where no message exists.
 *
 * ⚑ **Declared beside it so the two cannot come to mean different things.** They are one rule with
 * two audiences. ⚠️ **And nothing asserts that they stay in step** — the first version of this
 * paragraph claimed `send-gate.dom.test.ts` did, which is `219`'s file and references neither
 * constant. `nothing-to-send.dom.test.ts` pins this function's two branches and
 * `host-renderer-agreement.test.ts` pins the wire's refusal; that the WORDS of the two agree is a
 * judgement nobody has instrumented, and saying so is better than a citation that is not true.
 *
 * ⚠️ **`canAttach` is asked rather than assumed.** Both shipped mounts pass `true`, so in the app
 * today the sentence always names both ways — but naming a gesture a mount has switched off is
 * exactly the control-that-cannot-act `106` forbids, one layer down in the prose. The parameter is
 * what keeps the sentence true of whatever mount renders it.
 */
export function nothingToSendYet(canAttach: boolean): string {
  return canAttach ? 'Type a message, or attach a file, to send' : 'Type a message to send'
}
