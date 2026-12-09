import type { AgentModelChoice } from '../../../shared/model-choice-contracts'
import type { AgentIdentity, Provider } from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'

/**
 * # 🔴 685 · the control `677` built the doors for — a person chooses each agent's model and effort
 *
 * ⚑ **D-042 · what it chooses is the agent's DEFAULT** (R2): what its new conversations start on. A
 * default is a model and the effort it runs at, so the model menu has no blank — the provider's
 * own default is a row of it, by name — and a blank effort is the model's own default effort,
 * named by the door. ⚑ **UI-012 draws it with the one model picker** (`ModelPicker.vue`, over
 * `lib/model-lists.ts`): what was this module's menus, its pre-press verdict and its draft went with
 * the `<select>`s they fed.
 *
 * ⚑ **`677` §7, in its own words**: read the choice with `agentModelAndEffort`, save with
 * `setAgentModelAndEffort`, clear with all three `null`, draw the refusal's `reason`, and render
 * `whatAModelChoiceReaches` beside it. ⚠️ **This module is the half of that which has no Vue in
 * it**, so a node test over the real host reaches every word `AgentModelChoice.vue` draws without
 * mounting it (`home-attention.ts`' reason).
 *
 * ## ⚠️ Which provider the menus are for
 *
 * ⚑ **The one the sheet's *Runs on* row resolves** (`CapabilitiesSheet`'s `runsOn`) — the control
 * sits beside that choice and is about the same agent — ⚠️ **except, since `696`, for an agent with
 * no provider of its own holding a choice**, whose agent-started launches run on the CHOICE's
 * provider (`R31a`); see {@link theMenusAreFor}. ⛔ It offers no provider of its own: a model
 * belongs to a provider (`R25` §1.2), and a second provider menu beside the first would be two
 * answers to *what does this agent run on*.
 */

/**
 * 🔴 **`696` · which provider the menus are for** — `688` §1b, the half `691` left (§8.3).
 *
 * ⚑ **The sheet's resolved *Runs on*, except where a choice holds the provider instead.** An agent
 * with NO provider of its own resolves to the app's default for a launch a person starts
 * (`providerForALaunch`), and ⛔ **an agent-started launch of it runs on its CHOICE's provider**
 * (`R31a`: `inForce?.provider` is the first term of `admitGive`'s order). ⚠️ Until `696` the menus
 * were the screen's fallback provider's regardless — Codex (`RuntimeScreen`'s `DEFAULT_PROVIDER`) —
 * so *Change…* on a Claude choice opened Codex's rows, seeded nothing, and a save moved every
 * agent-started launch of it to Codex without a word.
 *
 * ⚑ With its own provider the menus are that provider's — the choice is either for it (in force) or
 * read by nothing, and neither is a reason to offer the
 * other provider's rows. ⚑ With no choice they are the resolved one, as `685` built.
 */
export function theMenusAreFor(
  runsOn: Provider,
  itsProvider: Provider | null,
  held: AgentModelChoice | null,
): Provider {
  return itsProvider === null && held !== null ? held.provider : runsOn
}

/**
 * 🔴 **`696` · the stand-in named the way every other surface names that agent** — {@link agentName}.
 *
 * ⛔ **`standIn` is a SLUG** — `STAND_IN_PROFILE`, BroBot's own, spelled `brobot` since `592` — and
 * printed as given the sheet read *"brobot’s list"* about the agent the rail, the Team page and the
 * header all call *BroBot*. ⚠️ `570`'s finding one word over: the difference narrowed to a capital
 * letter, and a person still reads it about their own main agent. ⚑ So the menus' note is handed the
 * NAME.
 */
export function theStandInNamed<C extends { readonly standIn: string | null }>(
  choice: C,
  identities: readonly AgentIdentity[] | null,
): C {
  return choice.standIn === null
    ? choice
    : { ...choice, standIn: agentName(choice.standIn, identities) }
}

/** Acknowledges the model choice cleared by the completed provider change. */
export function whatTheProviderPressCleared(): string {
  return 'Model cleared: provider changed.'
}

/** A held model choice can be cleared by selecting another provider. */
export function whatAProviderPressWouldClear(held: AgentModelChoice | null): string | null {
  return held === null ? null : 'Another provider clears this model.'
}
