import { type SessionSlot, stillStarting } from './session-slot'
import type { AssistantApart } from '../../../shared/assistant'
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
    | 'hasWorkedOnAServer'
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
  /** The person's assistant, which the window keeps out of its lists. */
  theAssistantApart(): AssistantApart | null
  profileExecution(): ProfileExecutionRead
  profileExecutionConflicts(): readonly string[]
  /** The profile folders, read with the disk work off the main thread. */
  profilesRead(): Promise<string[]>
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

  private launchesByIdentity(
    only: (slot: SessionSlot) => boolean = () => true,
  ): ReadonlySet<string> {
    const launching = new Set<string>()
    for (const slot of this.host.slots().values()) {
      if (slot.profileId === null) continue
      if (!only(slot)) continue
      launching.add(foldProfileName(slot.profileId))
    }
    return launching
  }

  identityUseNow(identities: readonly AgentIdentity[]): readonly IdentityUse[] {
    return identityUse(
      identities,
      this.deps.store.conversationsPerIdentity(),
      this.launchesByIdentity(),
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

  /**
   * The rows as they are when asked; only the profile folders are read after, with the disk work off
   * the main thread (1323).
   */
  async agentIdentities(): Promise<AgentIdentities> {
    const identities = this.deps.store.agentIdentities()
    const withRows = new Set(identities.map((identity) => identity.slug))
    const use = this.identityUseNow(identities)
    const assistant = this.host.theAssistantApart()
    const rest = {
      ...this.theServicesAmong(identities),
      ...(assistant === null ? {} : { assistant }),
      defaultApprovalMode: this.deps.store.defaultApprovalMode(),
      defaultApprovalModeChosen: this.deps.store.defaultApprovalModeChosen(),
      externalMcpServers: this.deps.store.externalMcpServers(),
    }
    const folders = await this.host.profilesRead()
    return {
      identities,
      use,
      foldersWithoutARow: folders.filter((folder) => !withRows.has(foldProfileName(folder))).sort(),
      ...rest,
    }
  }

  agentMemory(profileSlug: string): AgentMemoryReading {
    const profileId = foldProfileName(profileSlug)
    return this.memoryReading(profileId, readAgentMemory(this.memoryInputs(profileId)))
  }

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
      ...(this.deps.store.hasWorkedOnAServer(profileId) ? { alsoOnServers: true as const } : {}),
      amendments: this.deps.store.memoryAmendmentsOf(profileId),
      ...(this.deps.memoryKnowledge?.busy(profileId) ? { changing: true as const } : {}),
      ...(this.memoryHolding(profileId).hasUnfinishedMemoryChange
        ? { needsChecking: true as const }
        : {}),
      readAt: read.readAt,
    }
  }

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
        },
        whoDidIt(by),
      ),
    )
    return changed && this.memoryAmended(changed)
  }

  async undoAgentMemory(command: MemoryUndoAsked, by: Caller): Promise<AgentMemoryAmended | null> {
    const changed = await this.changeAgentMemory(command.profileId, (service, profileId) =>
      service.undo(profileId, command.sourceId, whoDidIt(by)),
    )
    return changed && this.memoryAmended(changed)
  }

  async checkInterruptedMemory(
    command: MemoryCheckAsked,
    by: Caller,
  ): Promise<MemoryChecked | null> {
    const changed = await this.changeAgentMemory(command.profileId, (service, profileId) =>
      service.checkInterrupted(profileId, whoDidIt(by)),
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
    if (this.host.closing() || !service) return null
    const profileId = foldProfileName(profileSlug)
    if (this.deps.store.agentIdentities().every(({ slug }) => slug !== profileId)) return null
    const result = await change(service, profileId)
    if (this.host.closing()) return null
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

  removeAgent(profileSlug: string): AgentRemoved {
    const folded = foldProfileName(profileSlug)
    const identities = this.deps.store.agentIdentities()
    const mine = this.identityUseNow(identities).find((use) => use.slug === folded)
    if (mine === undefined) return { ok: false, rail: 'no-such-agent' }
    const held = whatHoldsIt(mine)
    if (held.length > 0) return { ok: false, rail: 'it-is-still-held', held }
    const identity = identities.find((one) => one.slug === folded)?.id
    const was = identity === undefined ? null : this.host.retireTheEntryOf(identity)
    try {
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
    this.host.theWorldMoved('agents')
    return { ok: true, slug: folded }
  }

  /** The agents among `identities` that are services, by slug, for the window; nothing when none is. */
  private theServicesAmong(identities: readonly AgentIdentity[]): { services?: readonly string[] } {
    const read = this.host.profileExecution()
    if (!read.readable) return {}
    const conflicts = this.host.profileExecutionConflicts()
    const services = identities
      .filter((one) => kindOf(read, conflicts, one.id, one.createdAt) === 'service')
      .map((one) => one.slug)
    return services.length === 0 ? {} : { services }
  }
}
