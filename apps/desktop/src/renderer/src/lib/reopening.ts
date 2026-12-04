import { sessionPanel } from './session-panel'
import type { TranscriptState } from './transcript'

/**
 * 🔴 **Closing a conversation and opening it again, as one gesture — what it costs and what it is
 * waiting for** (470, lifted from `149`).
 *
 * ## ⛔ Why this is a module and not two copies
 *
 * ⚑ **`147` refused an automatic resume and wrote down why**: *"no action whose cost the user never
 * agreed to… The user is told and handed the button instead."* ⚠️ `149` then built the one surface
 * that offers it — the sign-in bar in `ConversationPane` — with the rule (*is this conversation
 * holding work a reopen would destroy?*) and the sentence (*what a reopen keeps and loses*) written
 * inline in that component.
 *
 * 🔴 **`470` needs the same offer on a second surface**, because HO-028 §3 ruled that an edit to a
 * grant with a launch boundary reaches a running conversation only when it next starts, and
 * *"offer the person a relaunch if they want it applied now — their press, never ours."*
 * ⛔ **Two surfaces reading one rule from two copies is `099`/`064`**, and it is precisely the class
 * `464` F3 named one subject over: *a grant's LABEL is derived by three readers; a grant's
 * SENTENCES are all literals.*
 *
 * ## ⚠️ The deixis is what had to move, and one sentence could not move on it alone
 *
 * ⛔ **`149`'s two waiting sentences opened *"Answer the question ABOVE first"* and *"THIS
 * conversation is still working"***, which are true of a bar attached to the conversation and false
 * of a row in a list of them. ⚑ Both now open on `It`, which the sign-in bar's own note names one
 * line above and the grant sheet's row names one column to the left. **The cost sentence did not
 * move at all**, because it was already written about the act rather than about the surface.
 *
 * ⚠️ **The turn sentence is a one-phrase swap and the question sentence is not** (`470 · relay
 * 1`). *"Answer the question above first"* without its *"above"* names no question at all, so the
 * row's version says which one is waiting before it asks for anything: *"It has a question
 * waiting. Answer that first…"*. ⛔ **A rewrite is not a deictic swap**, and a docblock that
 * flattened the two into one claim would send the next copy review past the sentence that changed.
 */

/** What a reopen would destroy if it happened right now, or `null` — nothing is in its way. */
export type ReopeningHeldBy = 'question' | 'turn' | null

/**
 * 🔴 **What the reopen would destroy if it were live right now** (149, from 148 M3) — unchanged in
 * `470` beyond moving here.
 *
 * ⛔ **The button was disabled only while a renderer command was in flight, and its sentence said
 * *"Nothing here is lost"*.** Both halves were wrong at once. A supersession is discovered by a
 * gesture — a queue or an interrupt — which can land while a turn is still running or a card is
 * still open; once that command settles, `busy` clears and the button goes live over live work.
 * Pressing it then ends the turn, terminally settles the open card (`markReopened` →
 * `settlePending`) and abandons a queued message.
 *
 * ⚑ **So the button waits instead**, and the surface says what it is waiting for. That is the same
 * judgement `147` made about the automatic resume it refused to ship. It costs one extra gesture —
 * answer the question, or stop the turn — and both are gestures the user was going to make anyway.
 *
 * An ENDED conversation holds nothing back: there is no turn to interrupt and its cards are settled
 * already, so the button stays live and reopening is exactly what it is for.
 */
export function reopeningHeldBy(state: TranscriptState): ReopeningHeldBy {
  if (sessionPanel(state).waiting > 0) return 'question'
  if (!state.ended && state.status !== 'idle') return 'turn'
  return null
}

/**
 * One sentence per state; `free` is a cost rather than a wait. `REOPEN_COSTS`
 * (`test/helpers/reopen-costs.ts`) is the measured list of what a reopen does, and
 * `what-a-reopen-costs.test.ts` holds this sentence to it.
 */
export const REOPENING_SAYS: Readonly<Record<'question' | 'turn' | 'free', string>> = {
  question: 'Answer first; reopening would close this question.',
  turn: 'Still working. Wait or stop before reopening.',
  free:
    'Reopening resets conversation-only approvals, leaves plan mode and stops background work. ' +
    'Queued messages send after reopening. “Always allow” stays saved.',
}

/** The sentence for a state — {@link REOPENING_SAYS} with `null` folded onto `free`. */
export function reopeningSays(heldBy: ReopeningHeldBy): string {
  return REOPENING_SAYS[heldBy ?? 'free']
}
