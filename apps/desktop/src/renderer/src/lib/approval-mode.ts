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

import type { Provider, ProviderCapabilities } from '@brobot2/shared'
import type { ProviderCapabilityMap } from '../../../shared/runtime-ipc'
import { ASKS_FIRST, ASKS_WHEN_NEEDED, askMeansIn } from '../../../shared/what-ask-does'
import { platformHere } from './this-computer'

const PLACES = { mac: 'a Mac', windows: 'Windows', server: 'a Linux server' } as const

/** What Ask does for these providers wherever they run, for a page that can't tell where. */
export function askMeansByDefault(
  capabilities: Partial<ProviderCapabilityMap> | null,
  nameOf: (provider: Provider) => string | undefined,
): string {
  const providers = Object.entries(capabilities ?? {})
  const exceptions = providers.flatMap(([provider, declared]) => {
    const name = nameOf(provider as Provider)
    const places = declared?.approvals.worksInItsFoldersUnasked
      ?.map((place) => PLACES[place])
      .join(' or ')
    if (!name || !places) return []
    const elsewhere = `On ${places}, ${name} edits files and runs most commands in the conversation's folder without asking.`
    return declared?.approvals.mayWorkUnaskedOnWindows
      ? [elsewhere, `${name} may do this on Windows too.`]
      : [elsewhere]
  })
  const summary = providers.some(([, declared]) => declared?.approvals.mayWorkUnaskedOnWindows)
    ? ASKS_WHEN_NEEDED
    : ASKS_FIRST
  return [summary, ...exceptions].join(' ')
}

/** What Ask does for one provider's agent, which runs on this computer or on a server. */
export function askMeans(
  approvals: ProviderCapabilities['approvals'] | undefined,
  onServer: boolean,
): string {
  return askMeansIn(
    approvals,
    onServer ? 'server' : /mac/i.test(platformHere()) ? 'mac' : 'windows',
  )
}

/** Describes the selected mode without adding another permission rule. */
export const YOLO_MEANS = 'Runs without asking. It can reach all your files.'
