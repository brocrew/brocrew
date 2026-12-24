import type { Provider, ProviderConnection } from '@brobot2/shared'
import type { AgentIdentity, IdentityCreator, NewAgent } from '../../shared/runtime-ipc'
import type { AgentRemoved } from '../../shared/agent-roster'
import type { ModelAndEffort } from '../../shared/model-choice-contracts'
import { refuse, type SpawnRefusal, type SpawnRefusalDetail } from './spawn-refusals'
import type { RulesAuthor } from '../../shared/own-instructions'
import type { AgentCreationBook } from '../database/index'
import { foldProfileName } from '../../shared/identity'
import { whoDidIt, type Caller } from './conversation-caller'
import type { CreateAgentOutcome } from './host-split/host-command-contracts'

/** The one sentence for a name that is already an identity, in the folded spelling the row has. */
function nameIsTaken(slug: string): string {
  return (
    `There is already an agent called ${foldProfileName(slug)}. An agent's name is its identity, ` +
    'so it cannot be reused — and names are compared without case, because a profile is its folder.'
  )
}

export type ServiceStart = ModelAndEffort & {
  readonly connection: ProviderConnection
}

/** What creating an agent reads from and writes through the host. */
export interface AgentCreationOperations {
  creation(): AgentCreationBook
  /** The profile a conversation runs as, live or as recorded; `null` when neither says. */
  profileOf(conversation: string): string | null
  keepServiceKind(created: AgentIdentity): void
  serviceConnection(id: string, provider: Provider | null, reader?: string): ProviderConnection
  connectionChoices(reader?: string): readonly string[]
  modelChoices(connectionId?: string): readonly string[]
  recordServiceConversation(created: AgentIdentity, start: ServiceStart): string
  removeAgent(profile: string): AgentRemoved
  theProviderOfConversation(conversation: string): Provider | null
  rulesAuthor(me: string, by: Caller): RulesAuthor | null
  theWorldMoved(what: 'agents'): void
  now(): number
}

/**
 * Bringing an agent into existence: the person's door from the window, and `create_agent`.
 *
 * Every agent may create one. The identity records who created it, and that creator's profile is
 * the one agent profile that may later change the new agent's standing rules.
 */
export class AgentCreation {
  constructor(private readonly ops: AgentCreationOperations) {}

  /** The person's door: refusals are thrown, for the window to show. */
  async createAgent(said: NewAgent, by?: Caller): Promise<AgentIdentity> {
    const start = this.serviceStart(said, said.provider)
    if (start !== null && 'rail' in start) throw new Error(start.reason)
    const actor = by === undefined ? null : whoDidIt(by)
    const creator: IdentityCreator | null =
      actor?.who === 'a-person'
        ? { by: 'a-person' }
        : actor?.who === 'the-app-itself'
          ? { by: 'this-app' }
          : actor?.who === 'an-agent'
            ? this.creatorOf(actor.agent)
            : null
    const identity = start === null ? said : { ...said, provider: start.connection.provider }
    const created = await this.ops.creation().createAgentIdentity(identity, creator)
    if (created === null) throw new Error(nameIsTaken(said.slug))
    if (start !== null) this.recordItsServiceConversation(created, start)
    // An identity row exists, so every surface that lists identities re-reads.
    this.ops.theWorldMoved('agents')
    return created
  }

  /**
   * `create_agent`: the name, then the new agent's own rules, written only on the call that
   * minted the row.
   */
  async createAgentFor(
    me: string,
    said: NewAgent,
    by: Caller,
    itsOwnRules: string | null,
  ): Promise<CreateAgentOutcome> {
    // Its provider: the one it names, else the creator's.
    const inherited = this.ops.theProviderOfConversation(me)
    const start = this.serviceStart(said, inherited, me)
    if (start !== null && 'rail' in start) return { ok: false, refusal: start }
    const provider = start?.connection.provider ?? said.provider ?? inherited
    const created = await this.ops
      .creation()
      .createAgentIdentity({ ...said, provider }, this.creatorOf(me))
    if (created === null) {
      return { ok: false, rail: 'agent-name-taken', detail: { agent: foldProfileName(said.slug) } }
    }
    // The rules are written after the name, so a second call naming this agent is refused by the
    // name before it reaches them; the database also refuses `its-creator` on a later version.
    let rules: Extract<CreateAgentOutcome, { ok: true }>['rules']
    try {
      const rulesAuthor = this.ops.rulesAuthor(me, by)
      rules =
        itsOwnRules === null
          ? null
          : await this.ops.creation().writeItsFirstRules(
              {
                profileSlug: created.slug,
                text: itsOwnRules,
                whoWroteIt: 'its-creator',
                ...(rulesAuthor === null ? {} : { author: rulesAuthor }),
                // The conversation that acted, as every settled act records it; the identity's
                // `created_by` holds the creating profile.
                by: whoDidIt(by),
                conversation: me,
                said: null,
                broughtBack: null,
              },
              this.ops.now(),
            )
      if (itsOwnRules !== null && rules === null && said.asAService === true)
        throw new Error('The service rules could not be saved')
    } catch (error) {
      // A creation that fails leaves no half-made identity, so the same name can be tried again.
      this.takeBackNewIdentity(created)
      throw error
    }
    const serviceConversation =
      start === null ? undefined : this.recordItsServiceConversation(created, start)
    // Announced after the rules are written, so a re-read sees them.
    this.ops.theWorldMoved('agents')
    return {
      ok: true,
      identity: created,
      rules,
      ...(serviceConversation === undefined ? {} : { serviceConversation }),
    }
  }

  private serviceStart(
    said: NewAgent,
    inherited: Provider | null,
    reader?: string,
  ): ServiceStart | SpawnRefusal | null {
    if (said.asAService !== true) return null
    const connectionId = said.connectionId?.trim()
    const model = said.model?.trim()
    if (!connectionId || !model) {
      const missing: NonNullable<SpawnRefusalDetail['missing']>[number][] = []
      if (!connectionId) missing.push('connectionId')
      if (!model) missing.push('model')
      return refuse('name-the-connection-and-model', {
        creatingService: true,
        missing,
        connections: this.ops.connectionChoices(reader),
        models: this.ops.modelChoices(connectionId),
      })
    }
    return {
      connection: this.ops.serviceConnection(connectionId, said.provider ?? inherited, reader),
      model,
      effort: said.effort?.trim() || null,
    }
  }

  private recordItsServiceConversation(created: AgentIdentity, start: ServiceStart): string {
    try {
      this.ops.keepServiceKind(created)
      return this.ops.recordServiceConversation(created, start)
    } catch (error) {
      this.takeBackNewIdentity(created)
      throw error
    }
  }

  private takeBackNewIdentity(created: AgentIdentity): void {
    try {
      const removed = this.ops.removeAgent(created.slug)
      if (!removed.ok)
        console.warn(`agent creation did not take back ${created.slug}: ${removed.rail}`)
    } catch (error) {
      console.warn(`agent creation did not take back ${created.slug}`, error)
    }
  }

  /** The identity a conversation creates agents as; `null` when nothing says which profile it runs. */
  creatorOf(conversation: string): IdentityCreator | null {
    const profile = this.ops.profileOf(conversation)
    return profile === null ? null : { by: 'an-agent', agent: foldProfileName(profile) }
  }
}
