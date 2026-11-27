/**
 * What the app is allowed to say about approvals (171).
 *
 * Extracted from the components on the same argument `plan-mode.ts` makes for plan mode: this copy
 * is governed by a rule, and a rule can only be enforced on wording a test can reach. The rule here
 * is 168 H1's finding — **the code claimed a boundary it does not have, and the mode was named after
 * the safer thing** — so every sentence below is checked against what the guard actually does.
 *
 * ## ⛔ The measurement the wording answers to
 *
 * In `auto`, `Bash {command: 'cat "<userData>/…/codex/auth.json"'}` reads a neighbouring credential
 * copy **with no card**: the guard hook yields on the mode check and `handleCanUseTool` returns
 * `allow`. In `ask` the same call still reaches the card, which shows the command in full. ⚑ Since
 * `726` (R92) the same is true of a structured `Read` or `Glob`: the path scan that refused one
 * naming the app's own data is gone, and BroBot reaches every folder, as the CLIs do.
 *
 * Keep the CLI allow-all modes: Claude's `--dangerously-skip-permissions` and Codex's `--yolo`. Describe that behavior accurately without inventing an allowlist mode or parsing shell commands here.
 */

import { YOLO_LABEL } from '../../../shared/runtime-ipc'

/**
 * ⛔ **What yolo means, said once, where the mode is chosen** (171 §3).
 *
 * ⚑ **031's register, and 167's shape** — the profile line beside it is `PROFILE_OWNS` in
 * `profile-words.ts`: one line, a colon, and then the things it actually names. A paragraph here
 * would be a paragraph nobody reads, which 031 rates as worse than nothing.
 *
 * ## 🔴 This docblock quoted that line, twice, and was wrong both times
 *
 * ⚠️ **`329` caught the first drift**: the quotation said *"the sessions **and sign-in** kept there"*
 * and truncated before the em-dash. It was corrected by hand — *"no test binds a comment"* — and by
 * 384 it was stale again, still reading *"its own CLAUDE.md"*, which `356` had retired because it is
 * one provider's filename stated for both.
 *
 * ⛔ **So it is a POINTER now and not a copy.** Twice is a pattern, and the second correction is the
 * one that says why: a comment that restates another module's sentence is a second string with
 * nothing keeping it equal, which is exactly what `384 §1.1`'s lift exists to stop.
 *
 * ⛔ **Note what the sentence below still names, and why it is untouched by that edit**: yolo can
 * reach *"the sign-ins kept in"* other profiles' folders, which remains true of every profile whose
 * provider keeps one. It is a statement about what a command can REACH, not about what a profile is
 * promised to hold.
 *
 * Describe selected mode without judgment. `ask` supplies approval cards rather than a promise that the app prevents every action. The shell-command reach statement is a narrower example of tool reach; structured tools can also access locations available to the process.
 */
export const YOLO_MEANS =
  'Yolo is what the CLIs call --dangerously-skip-permissions and --yolo: nothing is asked — except ' +
  'what a CLI’s own plan mode still asks while it plans — and a ' +
  'command it runs can reach anything you can — this app’s own data, the other profiles’ homes ' +
  'and the sign-ins kept in them included.'

/**
 * How an approval mode reads in a LIST rather than in a sentence (171 §2).
 *
 * ⚠️ **`null` is not a mode.** A session recorded before the column existed has no answer, and
 * *"unrecorded"* is that answer — never the default, because guessing `ask` here would present a
 * yolo session as a careful one.
 *
 * ⛔ The enum stays `auto` on the wire and in the ledger; this is the only place the renderer is
 * allowed to turn it into a word. See {@link YOLO_LABEL}.
 */
export function approvalModeLabel(mode: 'ask' | 'auto' | null | undefined): string {
  if (mode === 'auto') return YOLO_LABEL.toLowerCase()
  return mode ?? 'unrecorded'
}
