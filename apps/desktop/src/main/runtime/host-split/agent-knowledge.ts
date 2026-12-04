import { type SessionSlot, stillStarting } from './session-slot'
import { foldProfileName } from '../../../shared/identity'
import type {
  AgentIdentity,
  AgentIdentities,
  RuntimeChangeMessage,
} from '../../../shared/runtime-ipc'
import {
  type IdentityUse,
  identityUse,
  type AgentRemoved,
  whatHoldsIt,
} from '../../../shared/agent-roster'
import {
  type AgentMemoryReading,
  type MemoryAmendmentAsked,
  type AgentMemoryAmended,
  memoryChangeRefusal,
  type MemoryUndoAsked,
  type MemoryCheckAsked,
  type MemoryChecked,
} from '../../../shared/agent-memory'
// ⛔ **The ONE module in this feature that touches the filesystem**, which is why AgentKnowledge
// imports its two functions rather than learning to walk a store.
import {
  readAgentMemory,
  readAgentMemoryPaged,
  type AgentMemoryInputs,
  type AgentMemoryStoresRead,
  type MemoryService,
  type MemoryServiceResult,
} from '../agent-memory'
import { type Caller, whoDidIt } from '../conversation-caller'
import {
  kindOf,
  type ProfileExecution,
  type ProfileExecutionRead,
} from '../../profile-execution-file'
import type { RuntimeHostDeps } from '../host-dependencies'
import type { SessionStore } from '../../db/session-store'

type AgentKnowledgeDeps = {
  readonly store: Pick<
    SessionStore,
    | 'agentIdentities'
    | 'conversationsPerIdentity'
    | 'defaultApprovalMode'
    | 'defaultApprovalModeChosen'
    | 'externalMcpServers'
    | 'hasPendingMemoryAmendment'
    | 'hasPendingMethodChange'
    | 'memoryAmendmentsOf'
    | 'removeAgentIdentity'
  >
} & Pick<RuntimeHostDeps, 'memoryKnowledge' | 'providerHomePath' | 'providerHomesRoot'>

/** What AgentKnowledge reaches in RuntimeHost, each read only when called. */
interface AgentKnowledgeHost {
  slots(): ReadonlyMap<string, SessionSlot>
  closing(): boolean
  profileExecution(): ProfileExecutionRead
  profileExecutionConflicts(): readonly string[]
  profiles(): string[]
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  retireTheEntryOf(identity: string): ProfileExecution | null
  settleTheRetiredEntryOf(identity: string, was: ProfileExecution): void
  /** Removes a profile and ends the proposals still waiting about it, in one write. */
  removeWithItsAsks(profile: string, remove: () => boolean): boolean
}

/** Which agent identities exist and which are in use, an agent's removal, and the reads and changes of its memory. */
export class AgentKnowledge {
  constructor(
    private readonly readDeps: () => AgentKnowledgeDeps,
    private readonly host: AgentKnowledgeHost,
  ) {}

  private get deps(): AgentKnowledgeDeps {
    return this.readDeps()
  }

  private get slots(): ReadonlyMap<string, SessionSlot> {
    return this.host.slots()
  }

  private get closing(): boolean {
    return this.host.closing()
  }

  private get profileExecution(): ProfileExecutionRead {
    return this.host.profileExecution()
  }

  private get profileExecutionConflicts(): readonly string[] {
    return this.host.profileExecutionConflicts()
  }

  /**
   * 🔴 **Every agent identity a person could grant something to, and the switch** (355, HO-008 §3).
   *
   * ⚑ **Two lists, and the difference between them is the whole answer.**
   * {@link RuntimeHost.profiles} is a `readdir` of `provider-homes/`; `store.agentIdentities` is
   * the ROWS. A folder without a row is an identity nothing has ever run as:
   * `admitGive` refuses a give to it (`no-such-profile`), so
   * it is reported as what it is rather than offered as something to configure. ⛔ **Nothing here
   * creates a row** — asking what identities exist may not bring one into being, which is criterion
   * 12 read from the reading side.
   *
   * ⚠️ **Folded before it is compared.** The rows key folded slugs (238) and a directory keeps the
   * spelling its first session ran under, so `Developer/` and the row `developer` are one identity
   * and must not be reported as a row plus an orphan.
   */
  /**
   * 🔴 **Which identities this host is holding a conversation for RIGHT NOW** — folded slugs (558,
   * found in review).
   *
   * ⛔ **The one referent of an identity that is not in the database.** `store.create` —
   * and through it the identity row's `INSERT OR IGNORE` — runs from `onRegistered`, which is AFTER
   * the provider has been spawned. ⚠️ Between `createSession` and `onRegistered` a freshly created
   * identity has no session and nothing pointing at it, so every ledger-derived reason
   * is false and a removal in that window succeeds — and `onRegistered` then puts the row back,
   * unbound from the conversation a person is watching start.
   *
   * ⚑ **Every phase, not just `starting`.** {@link SessionSlot.profileId} is fixed at the
   * reservation and never assigned again, so it answers for a slot whose provider has not arrived;
   * a LIVE slot's session row already makes the count non-zero, so including it is redundant and
   * harmless, and the rule stays *this host is running or starting a conversation as it* rather
   * than a statement about which side of `onRegistered` the answer was taken on.
   *
   * ⚠️ **Folded here.** A slot keeps whatever spelling its launcher typed
   * (`input.profileId ?? DEFAULT_PROFILE_ID`); the roster's slugs are folded by a database
   * constraint, so the two meet on one spelling (238).
   *
   * 🔴 **724 · `714` F-4 — and asked a second time for the launches still STARTING** ({@link
   * identityUseNow}). ⚑ Both walks run in one synchronous expression, with nothing awaited between
   * them, so they read one moment of the slot map too.
   */
  private launchesByIdentity(
    /**
     * ⚑ **724 · which slots count** — every one by default, which is {@link IdentityUse.isLaunching}'s
     * rule; {@link stillStarting} for {@link IdentityUse.isStarting}. ⛔ A filter on the ONE walk
     * rather than a second loop.
     */
    only: (slot: SessionSlot) => boolean = () => true,
  ): ReadonlySet<string> {
    const launching = new Set<string>()
    for (const slot of this.slots.values()) {
      // ⛔ **A slot that cannot NAME its identity is left out, and that is its own field's rule**:
      // `null` means *this slot cannot name its identity*, never *it has none* — a resumed row
      // adopted out of a provider home carries no `profile_id`. ⚠️ Such a slot holds no identity
      // row back, because it points at none; what would hold one is its session, which is a row
      // and is counted.
      if (slot.profileId === null) continue
      if (!only(slot)) continue
      launching.add(foldProfileName(slot.profileId))
    }
    return launching
  }

  /**
   * ⚑ **724 · what each identity has done and what holds it, at ONE moment** — the pure fold
   * ({@link identityUse}) over the store's history and this host's slots, for the two readers that
   * need it: {@link agentIdentities}, the window's read, and {@link removeAgent}, the door.
   *
   * ⛔ **One helper and not two call sites**, so the door and the read cannot come to fold different
   * facts; ⚠️ the door reads nothing the starting walk adds ({@link whatHoldsIt} asks
   * {@link IdentityUse.isLaunching}), which is stated rather than dressed as a guard.
   */
  identityUseNow(identities: readonly AgentIdentity[]): readonly IdentityUse[] {
    return identityUse(
      identities,
      this.deps.store.conversationsPerIdentity(),
      this.launchesByIdentity(),
      // 🔴 **724 · `714` F-4 — the launches still starting**, so the Team page can tell a start from
      // a running conversation ({@link IdentityUse.isStarting}).
      this.launchesByIdentity(stillStarting),
    ).map((use) => ({
      ...use,
      ...this.memoryHolding(use.slug),
      ...(this.deps.store.hasPendingMethodChange(use.slug)
        ? { hasUnfinishedMethodChange: true }
        : {}),
    }))
  }

  private memoryHolding(slug: string): {
    hasUnfinishedMemoryChange?: true
    isChangingMemory?: true
  } {
    if (this.deps.memoryKnowledge?.busy(slug)) return { isChangingMemory: true }
    return this.deps.store.hasPendingMemoryAmendment(slug) || this.deps.memoryKnowledge?.held(slug)
      ? { hasUnfinishedMemoryChange: true }
      : {}
  }

  agentIdentities(): AgentIdentities {
    const identities = this.deps.store.agentIdentities()
    const withRows = new Set(identities.map((identity) => identity.slug))
    return {
      identities,
      // 🔴 **558 · what each identity has DONE, and what is still pointing at it** (`HO-063`
      // gap 1). ⛔ **On the read the window already makes**, for `externalMcpServers`' reason two
      // fields down and sharper: the roster draws a removal control per row against the facts that
      // would refuse it, and two reads could disagree about a conversation started between them —
      // a control offered for an identity the door then refuses.
      //
      // ⚑ **ONE statement for the whole population**, not one per identity: the store's
      // `conversationsPerIdentity` groups over `provider_session_identity_idx` in one pass.
      // ⚠️ The fold that turns it into a row per identity is PURE and lives in
      // `shared/agent-roster.ts`, so `removeAgent` below reaches the same answer without a second
      // reading of anything.
      use: this.identityUseNow(identities),
      // ⚠️ **Only `HOME_FOLDER`'s subtree, and that is a scope statement rather than an omission**
      // — `listProfileIds` reads the one folder every home lives in (`provider-homes.ts`), so there
      // is no other subtree for an orphan to be hiding in.
      foldersWithoutARow: this.host
        .profiles()
        .filter((folder) => !withRows.has(foldProfileName(folder)))
        .sort(),
      ...this.theServicesAmong(identities),
      // 🔴 **The second thing on `app_policy`, carried on the read the window already makes**
      // (500). ⛔ **Not a second read door**: this window asks for the roster once at mount and
      // again after every write, and a person's launch default has exactly the same *nobody has
      // answered yet* window as the provider resolution that reads this same object — see
      // `RuntimeScreen.frontDoorProvider`, whose docblock rules that window open on purpose.
      // ⚠️ A separate command would have been a second moment, and two moments is how the sentence
      // a person reads and the value their launch sends come apart.
      defaultApprovalMode: this.deps.store.defaultApprovalMode(),
      defaultApprovalModeChosen: this.deps.store.defaultApprovalModeChosen(),
      // 🔴 **516 · the registry, carried on the read the window already makes** (`507` §5). ⛔ **Not
      // a second read door**, and the reason is sharper than `defaultApprovalMode`'s beside it: the
      // sheet draws a tick-box per registered server against the ids each identity holds, and two
      // reads could disagree about a server removed between them — a box with no row to name.
      externalMcpServers: this.deps.store.externalMcpServers(),
    }
  }

  /**
   * 🔴 **What one identity has written down, under every provider, right now** (625, `EXT-015` §1)
   * — the Team page's door, and the popup's live half.
   *
   * ## ⛔ It is the read a conversation's own copy cannot be
   *
   * ⚠️ **`SessionInstructions.agentMemory` is taken at launch and the conversation keeps it.**
   * `EXT-015` §0's defect is that sentence's consequence: BroBot wrote its note DURING a run, so
   * the popup opened in that very conversation shows a store missing the entry a person came to
   * remove. ⛔ **This walk happens when the popup opens**, and `readAt` says so.
   *
   * ## ⚑ Two seams and no path scheme of its own
   *
   * ⛔ **{@link RuntimeHostDeps.providerHomePath} is `deriveProviderHome` and touches nothing** —
   * the one seam that may answer *where would this home be* without provisioning it (112, review
   * HIGH). ⚠️ {@link RuntimeHostDeps.providerHomesRoot} is optional and its absence is a real
   * answer: a host that cannot name the root cannot check containment, so every entry comes back
   * unamendable rather than every entry coming back amendable.
   *
   * ⛔ **Never `null` and never a refusal**, which is {@link RuntimeHost.agentInstructions}' own
   * contract: an identity with no row and one that has never run both answer stores nobody has
   * written to, and criterion 12 is enforced on the WRITE.
   */
  agentMemory(profileSlug: string): AgentMemoryReading {
    const profileId = foldProfileName(profileSlug)
    return this.memoryReading(profileId, readAgentMemory(this.memoryInputs(profileId)))
  }

  /**
   * ⚑ **F093 · C8 b — what this agent has written down, one page at a time** — {@link agentMemory}
   * past the twenty files it lists: each store's fixed files on the first page, then its topic files
   * or notes after `after`, with each store's `total` and `nextAfter`.
   */
  agentMemoryPage(profileSlug: string, after: string | null, limit: number): AgentMemoryReading {
    const profileId = foldProfileName(profileSlug)
    return this.memoryReading(
      profileId,
      readAgentMemoryPaged(this.memoryInputs(profileId), { after, limit }),
    )
  }

  /** One walk of the stores, with the amendments and change state the panel shows beside it. */
  private memoryReading(profileId: string, read: AgentMemoryStoresRead): AgentMemoryReading {
    return {
      profileId,
      stores: read.stores,
      amendments: this.deps.store.memoryAmendmentsOf(profileId),
      ...(this.deps.memoryKnowledge?.busy(profileId) ? { changing: true as const } : {}),
      ...(this.memoryHolding(profileId).hasUnfinishedMemoryChange
        ? { needsChecking: true as const }
        : {}),
      // ⛔ **The walk's OWN stamp, not `this.now()`** — the reader takes it above its first syscall
      // (`stamp-a-measurement-when-you-ask-not-when-it-answers`), and a number taken here would
      // date the listing with the moment the last file finished.
      readAt: read.readAt,
    }
  }

  /**
   * ⚑ **What both memory doors hand the reader** — one derivation, so the READ and the WRITE
   * cannot disagree about where a store is.
   *
   * ⛔ **`providerHomesRoot` is read through its optional seam and defaults to `null`**, never to a
   * guessed directory: the root is the anchor the whole containment check hangs off, and a wrong
   * one would make every claim pass (its own declaration says so).
   */
  memoryInputs(profileId: string): AgentMemoryInputs {
    return {
      profileId,
      homeOf: (provider) => this.deps.providerHomePath(provider, profileId),
      homesRoot: this.deps.providerHomesRoot?.() ?? null,
    }
  }

  async amendAgentMemory(
    command: MemoryAmendmentAsked,
    by: Caller,
  ): Promise<AgentMemoryAmended | null> {
    const changed = await this.changeAgentMemory(command.profileId, (service, profileId) =>
      service.amend(
        {
          profile: profileId,
          provider: command.provider,
          entry: command.entry,
          act: command.act,
          text: command.text,
          confirmed: command.confirmed,
        },
        whoDidIt(by),
      ),
    )
    return changed && this.memoryAmended(changed)
  }

  async undoAgentMemory(command: MemoryUndoAsked, by: Caller): Promise<AgentMemoryAmended | null> {
    const changed = await this.changeAgentMemory(command.profileId, (service, profileId) =>
      service.undo(profileId, command.sourceId, command.confirmed, whoDidIt(by)),
    )
    return changed && this.memoryAmended(changed)
  }

  async checkInterruptedMemory(
    command: MemoryCheckAsked,
    by: Caller,
  ): Promise<MemoryChecked | null> {
    const changed = await this.changeAgentMemory(command.profileId, (service, profileId) =>
      service.checkInterrupted(profileId, command.confirmed, whoDidIt(by)),
    )
    if (changed === null) return null
    return changed.result.ok
      ? { done: true, reading: changed.reading }
      : this.memoryChangeRefused(changed)
  }

  /**
   * One memory change through the service, for a known identity while the host is open, with the
   * reading as it stands after it. `null`: closing, no service, or no such identity.
   */
  private async changeAgentMemory(
    profileSlug: string,
    change: (service: MemoryService, profileId: string) => Promise<MemoryServiceResult>,
  ): Promise<{ result: MemoryServiceResult; reading: AgentMemoryReading } | null> {
    const service = this.deps.memoryKnowledge
    if (this.closing || !service) return null
    const profileId = foldProfileName(profileSlug)
    if (this.deps.store.agentIdentities().every(({ slug }) => slug !== profileId)) return null
    const result = await change(service, profileId)
    if (this.closing) return null
    return { result, reading: this.agentMemory(profileId) }
  }

  private memoryAmended(changed: {
    result: MemoryServiceResult
    reading: AgentMemoryReading
  }): AgentMemoryAmended {
    return changed.result.ok && changed.result.amendment
      ? { done: true, amendment: changed.result.amendment, reading: changed.reading }
      : this.memoryChangeRefused(changed)
  }

  /** A memory change the service did not make, said with the reading as it stands now. */
  private memoryChangeRefused({
    result,
    reading,
  }: {
    result: MemoryServiceResult
    reading: AgentMemoryReading
  }) {
    return {
      done: false as const,
      refused: memoryChangeRefusal(result.ok === false ? result.reason : undefined),
      ...(result.ok === false && result.cause ? { cause: result.cause } : {}),
      reading,
    }
  }

  /**
   * 🔴 **Remove an identity nothing runs** (558, `HO-063` gap 1) — and REFUSE, by name, when
   * something does.
   *
   * ## ⛔ What *nothing runs* turned out to mean
   *
   * ⚠️ **`HO-063` gap 1 says *"a way to remove one nothing runs"* and leaves the word open.** ⛔ The
   * database has already answered most of it: `provider_session.agent_identity_id` points here
   * with `NO ACTION`, so a bare `DELETE` RAISES for any identity a conversation was ever recorded
   * as. 🔴 **So *nothing runs* is *nothing has
   * EVER run it*, not *nothing is running it right now*** — a live-only reading would make a
   * removal legal the moment somebody closed a window, and would take away the identity a person
   * was talking to an hour ago.
   *
   * ⚑ **And TWO more referents no foreign key catches**, which is why this is a refusal and not
   * a cascade:
   *
   * - ⛔ **this app launches the name** — the front door opens a conversation as
   *   `DEFAULT_PROFILE_ID`, and that launch writes the identity's row, so removing it survives
   *   exactly until the next launch. ⚠️ Letting that press succeed and the row come back is a
   *   surface reporting a settlement that did not hold, which is HO-029 §3.
   * - 🔴 **a launch is in flight for it** (found in review). `store.create` — and through it the
   *   identity row's `INSERT OR IGNORE` — runs from `onRegistered`, AFTER the provider is
   *   spawned. ⛔ **Between `createSession` and registration a freshly created identity has written
   *   no row at all**, so every ledger-derived reason is false, the press succeeds, and
   *   `onRegistered` puts the row back unbound from the conversation a person is watching start.
   *   ⚑ {@link launchesByIdentity} is the only fact here the database does not hold.
   *
   * ## 🔴 The refusal and the roster are ONE derivation
   *
   * ⛔ **`whatHoldsIt` is read here and drawn there**, off the same `IdentityUse` the roster
   * carries. ⚠️ A door that decided this for itself and a surface that decided it again is two
   * answers to one question — `460` F1's shape — and the visible half of it is a control offered
   * for an identity the press then refuses.
   *
   * ⚑ **The store's `DELETE` is still the last line of defence and is deliberately not wrapped.**
   * If it ever raises, the rails above it are wrong, and a `catch` here is how that would stay
   * invisible.
   */
  removeAgent(profileSlug: string): AgentRemoved {
    const folded = foldProfileName(profileSlug)
    const identities = this.deps.store.agentIdentities()
    const mine = this.identityUseNow(identities).find((use) => use.slug === folded)
    // ⛔ **Existence first, and it is the store's own list rather than a second lookup** — one
    // reading of the roster answers both questions, and criterion 12 is the same refusal the
    // configuration doors give: a name with no row is not a thing to un-create.
    if (mine === undefined) return { ok: false, rail: 'no-such-agent' }
    const held = whatHoldsIt(mine)
    if (held.length > 0) return { ok: false, rail: 'it-is-still-held', held }
    const identity = identities.find((one) => one.slug === folded)?.id
    const was = identity === undefined ? null : this.host.retireTheEntryOf(identity)
    try {
      // ⚠️ **`false` here would mean the row went between the read and the write.** It is reported
      // as the same refusal a missing name gets, because that is what it now is.
      const removed = this.host.removeWithItsAsks(folded, () =>
        this.deps.store.removeAgentIdentity(folded),
      )
      if (!removed) {
        if (this.deps.store.hasPendingMemoryAmendment(folded))
          return { ok: false, rail: 'it-is-still-held', held: ['unfinished-memory-change'] }
        if (this.deps.store.hasPendingMethodChange(folded))
          return { ok: false, rail: 'it-is-still-held', held: ['unfinished-method-change'] }
        return { ok: false, rail: 'no-such-agent' }
      }
    } finally {
      if (identity !== undefined && was !== null) this.host.settleTheRetiredEntryOf(identity, was)
    }
    // 🔴 **534 · a row left the table, so every surface that lists identities is stale** — the other
    // direction of {@link RuntimeHost.createAgent}'s announcement and the same rule: *the roster
    // moved*.
    this.host.theWorldMoved('agents')
    return { ok: true, slug: folded }
  }

  /** The agents among `identities` that are services, by slug, for the window; nothing when none is. */
  private theServicesAmong(identities: readonly AgentIdentity[]): { services?: readonly string[] } {
    const read = this.profileExecution
    if (!read.readable) return {}
    const conflicts = this.profileExecutionConflicts
    const services = identities
      .filter((one) => kindOf(read, conflicts, one.id, one.createdAt) === 'service')
      .map((one) => one.slug)
    return services.length === 0 ? {} : { services }
  }
}
