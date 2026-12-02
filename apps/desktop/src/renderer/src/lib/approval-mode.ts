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

/** Describes the selected mode without adding another permission rule. */
export const YOLO_MEANS = 'Runs without asking. It can reach all your files.'

export const YOLO_MEANS_FOR_AGENTS_IT_STARTS = 'Agents it starts also run without asking.'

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
