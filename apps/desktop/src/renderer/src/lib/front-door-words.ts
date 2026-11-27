import { PROVIDER_NAME, providerName, type Provider } from '../../../shared/runtime-ipc'
import type { ItsProvider, StartedOn } from '../../../shared/agent-roster'
import { DRAWER_TABS, TAB_OF_THE_SETTINGS } from './drawer'

type ProviderNames = Readonly<Partial<Record<Provider, string>>>

export function providerNamesIn(lookup: (provider: Provider) => string | undefined): ProviderNames {
  return Object.fromEntries(
    (Object.keys(PROVIDER_NAME) as Provider[]).flatMap((provider) => {
      const name = lookup(provider)
      return name === undefined ? [] : [[provider, name]]
    }),
  )
}

const nameOf = (provider: Provider, names: ProviderNames | undefined): string =>
  names === undefined ? providerName(provider) : (names[provider] ?? 'the provider')

/**
 * # ⛔ The one decision the front door still makes for you (417 §3, HO-022 §2)
 *
 * ## Why there is a sentence here at all
 *
 * HO-022 §2 removed every control from the new-conversation screen on the grounds that
 * *"provider, model and approvals are defaults, **changeable afterwards** where every other
 * setting lives."* ⚑ **Two of those three are.** The agent card's model picker sends
 * `setSessionSetting{kind:'model'}` (UI-012) and its approval mode (`CardApproval.vue`) sends
 * `setApprovalMode`; both write the row and both survive a resume.
 *
 * 🔴 **The provider is not, and it is not close.** `417 §3` looked for a door and found none:
 * `provider` is the one required field of `CreateSessionInput`; **no arm of the wire union carries
 * both a provider and a `sessionId`** (seven arms carry a provider, and every one of them is about
 * a provider rather than about a conversation — `checkProviderAuth`, `listLibrary`, …); none of
 * the twelve `UPDATE provider_session` statements sets it; and on the live session both `provider`
 * and the `handle` it built are `readonly`. ⛔ **Changing it would not be a setter**:
 * `createRuntime` returns a different CLASS per provider, the provider home is
 * `…/<profile>/<provider>`, and `external_ref` holds the old provider's thread id, which is what a
 * resume reattaches by. It is an end-and-relaunch.
 *
 * ## ⛔ So the answer is not a picker put back
 *
 * The dispatch's own rule: *"If a default cannot be changed later, the front door is making a
 * decision silently and permanently on a person's behalf… the honest answer is not to re-add a
 * picker — it is to say so where the default is applied, in one sentence a person can act on."*
 * ⚠️ **`Nothing unwired implies a working state`**, and a default that looks provisional and is
 * permanent is exactly that shape.
 *
 * ## ⚠️ What makes this a sentence and not a comment
 *
 * Standing rule 5. Every clause below is pinned by `a-front-door-that-asks-nothing.dom.test.ts`
 * against the thing that makes it true, not against itself:
 *
 * - the provider NAME comes from the caller, through {@link providerName} — `151`'s rule, that a
 *   provider named in running prose is spelled the way a person reads it and never as the wire id;
 *   and the two providers must produce different text;
 * - *"cannot be changed"* is pinned by a source census over the main process — no
 *   `UPDATE provider_session SET provider`, no `setProvider`, `provider` in one command arm;
 * - *"model and approvals can"* is pinned by the two live controls existing **as controls a person
 *   can press** — the agent card's model and its approval mode's confirm, both offered only where
 *   the conversation's settings are not fixed, which is the one state where this clause is false.
 *
 * ⚠️ **It is a sentence about a conversation that has not started**, so *"later"* means while it is
 * running. An ended conversation can change neither, and neither can the person reading this.
 *
 * ⛔ **The day any of those stops holding, the test goes red and this sentence comes out** — which
 * is the whole difference between a rendered fact and a description of the system (standing rule
 * 8, applied to a person's screen rather than to a model's).
 */

/**
 * Where the two settings that ARE changeable live — **read off the tab strip, never typed here**.
 *
 * ⛔ **A sentence that names a surface owns a claim about that surface's name.** `DRAWER_TABS`
 * already holds the word a person reads on the tab whose agent card holds the model and the
 * approval mode; typing it here would be a second copy of a label, so renaming the tab renames
 * the sentence.
 */
const SETTINGS_TAB = DRAWER_TABS.find((tab) => tab.id === TAB_OF_THE_SETTINGS)
export const CHANGEABLE_LIVE_IN = SETTINGS_TAB ? `the ${SETTINGS_TAB.label} tab` : 'the drawer'

/**
 * What a new conversation will run on, and that it will not run on anything else.
 *
 * ⚠️ **One sentence and one clause per fact.** `031`'s rule is about how much a person reads, and
 * since `579` this is the ONLY always-on line the screen has: the credential note that used to sit
 * under it is behind a press now, and so is {@link LAUNCH_APPROVAL_BOUND} —
 * see {@link FOLDED_ON_THE_FRONT_DOOR} for which prose folded and which had to stay.
 */
export function providerIsFixed(provider: Provider, names?: ProviderNames): string {
  return `${nameOf(provider, names)} stays fixed. Change model and approvals in ${CHANGEABLE_LIVE_IN}.`
}

/**
 * 🔴 **The same fact, said at the IDENTITY instead of at the front door** (433, HO-025 through
 * `433` relay 1).
 *
 * ⛔ **It exists because a control exists.** HO-025: *"changing it means a new conversation, and the
 * app should SAY that rather than offer a control that silently relaunches."* ⚑ `417` shipped the
 * front door's half of this and `427` measured it true; a person who can now CHANGE the default has
 * to be told what changing it does, at the moment they can do it.
 *
 * ⚠️ **Beside {@link providerIsFixed} rather than in the sheet**, on that sentence's own rule: two
 * sentences about one fact, one module, so a ruling that moves moves both. ⛔ **It says nothing
 * about which program suits which work** — HO-025 §4 is explicit that that is chosen per piece of
 * work, and a sentence that recommended anything would be this app holding an opinion it was told
 * not to hold.
 *
 * ⚑ **The provider NAME comes through {@link providerName}** — 151's rule, that a provider in
 * running prose is spelled the way a person reads it and never as the wire id.
 *
 * 🔴 **`696` · *you start*, where it said *started*** (`691` §8.3, found by its seam reviewer). ⛔ The
 * resolved provider is `providerForALaunch`'s — a launch a PERSON starts. **An agent-started launch
 * resolves differently**: a person's model choice in force holds its provider (`R31a`), and with no
 * choice it is the agent's own, then its giver's (`admitGive`'s order). ⚠️ So for an agent with no provider of its own holding a Claude choice, *"the next
 * conversation started as this identity will run on Codex"* (the screen's fallback) sat above
 * *"another agent that starts this one … runs it on Claude"* — and the second was true.
 * ⚑ Scoped to what it derives from; the model control below says the agent-started half, rendered
 * from the choice. A new-conversation door may override this default locally; this sheet reports
 * the identity's default rather than a choice made in that door.
 *
 * @param provider what a launch as this identity WOULD run on today, resolved by
 *   `providerForALaunch` — never the raw column, because *nobody has said* is not a thing to print.
 * @param aDoorAsks whether the start door offers a provider choice. Without this flag, the helper
 *   does not promise one.
 * @param isService whether gives keep the service's single conversation.
 */
export function providerTakesEffectNextTime(
  provider: Provider,
  aDoorAsks = false,
  isService = false,
  names?: ProviderNames,
): string {
  if (isService) {
    return 'New work goes to one service conversation, started by the first accepted give. Changing the default keeps its provider; existing work stays put.'
  }
  return (
    `Default for new work without a chosen provider or model: ${nameOf(provider, names)}` +
    (aDoorAsks ? ', unless you choose another where you start it. ' : '. ') +
    'Changing it starts nothing; existing work stays put.'
  )
}

/**
 * ⛔ **The clause that makes this a setting rather than a choice about one conversation** — said
 * ONCE beside the control, which is `482`'s rule about the part that is not per-option.
 *
 * Explain that a default mode applies to every future conversation until changed, rather than being a one-conversation choice. Persisted automatic mode must not silently imply fresh consent each time.
 *
 * ⚠️ **It names where a conversation's OWN mode changes**, because the two are different acts and a
 * person who wants to change only this one should not have to press this.
 */
export const LAUNCH_APPROVAL_BOUND = `Default for new conversations; open ones keep their mode. Change one in ${CHANGEABLE_LIVE_IN}.`

/**
 * # ⛔ What a `Record` here does NOT buy, said out loud (579 review)
 *
 * ⚑ **The type gives `toggle()` and `open` their closed key set** — a third fold cannot be
 * TOGGLED without a name. ⛔ **It does not tie a key to a control**, which is the half the
 * sentence above promises, and a claim with no instrument is a comment (standing rule 5).
 *
 * ⚠️ **`FOLDED_EXPLANATIONS` stood here and nothing imported it.** A derived roster that no
 * reader consumes is `a-line-no-mutation-can-kill-is-not-carrying-its-rule`: replace its body
 * with `[]` and the whole gate stays green. ⚑ **The reader it was missing is a census**, and it
 * lives where the other disclosure rules live —
 * `scripts/test/info-disclosure-reach.test.mjs` · *every key in the front door's fold table has an
 * opener that renders its word* — which walks this table's keys and requires
 * `data-cy="launcher-why-<key>"` plus `FOLDED_ON_THE_FRONT_DOOR.<key>` in the template for each.
 */

/**
 * What the provider control's empty choice means for one agent: nothing saved for it, and what its
 * conversations say instead ({@link ItsProvider}).
 */
export function noProviderSavedSays(runsOn: ItsProvider | null, names?: ProviderNames): string {
  if (runsOn?.from === 'its-conversations') {
    return `Not saved: its conversations ran on ${nameOf(runsOn.provider, names)}`
  }
  if (runsOn?.from === 'its-conversations-differ')
    return 'Not chosen: its conversations ran on both'
  return 'Not chosen yet'
}

export function agentProviderSays(runsOn: ItsProvider, names: ProviderNames): string {
  return runsOn.provider === null
    ? noProviderSavedSays(runsOn, names)
    : nameOf(runsOn.provider, names)
}

/** How many of an agent's conversations started on each provider: "Claude (2) and Codex (1)". */
function startedOnSaid(startedOn: StartedOn, names?: ProviderNames): string {
  return (Object.keys(startedOn) as Provider[])
    .filter((provider) => startedOn[provider] > 0)
    .map((provider) => `${nameOf(provider, names)} (${String(startedOn[provider])})`)
    .join(' and ')
}

/**
 * An agent whose conversations ran on both providers, with none saved: no agent can start a new
 * conversation with it until a person chooses, and this is where a person reads that. `name` is
 * the agent's, or null where the sentence stands on its own sheet.
 */
export function aProviderNotChosenSays(
  name: string | null,
  startedOn: StartedOn,
  names?: ProviderNames,
): string {
  const who = name ?? 'this agent'
  return (
    `Choose a provider for ${who}: its conversations ran on ${startedOnSaid(startedOn, names)}, so no ` +
    `agent can start a new conversation with it until a person chooses one on its sheet.`
  )
}
