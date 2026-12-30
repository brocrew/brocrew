import { compatibilityConnectionId, providerDescriptor, type Provider } from '@brobot2/shared'
import { OFFERED_PROVIDERS } from '@brobot2/shared/providers'
import type { AssistantApart } from '../../shared/assistant'
import type { ModelAndEffort } from '../../shared/model-choice-contracts'
import type { OwnInstructionsVersion, OwnInstructionsWrite } from '../../shared/own-instructions'
import { PRODUCT_NAME } from '../../shared/product-name'
import type { ProviderLaunchChoices } from '../../shared/provider-launch'
import { THE_APP_DID_IT, type ActedBy } from '../../shared/who-did-it'
import type { SessionStore } from '../db/session-store'
import type { RuntimeHostDeps } from './host-dependencies'

const ITS_ROLE = 'assistant'
const ITS_NAME = 'Assistant'

interface AssistantMakingHost {
  deps(): Pick<RuntimeHostDeps, 'assistantText' | 'door' | 'newSessionId'> & {
    readonly store: Pick<
      SessionStore,
      | 'agentIdentityOf'
      | 'conversationsPerIdentity'
      | 'create'
      | 'defaultApprovalMode'
      | 'ownInstructionsOf'
      | 'recordedOne'
    >
  }
  createAgent(slug: string): Promise<unknown>
  removeAgent(slug: string): unknown
  writeRules(said: OwnInstructionsWrite, at: number): Promise<OwnInstructionsVersion | null>
  markSeen(slug: string, version: number, by: ActedBy): Promise<unknown>
  nameIt(slug: string, name: string): Promise<unknown>
  /** With no connection named, for the one a new conversation would start on. */
  launchChoices(provider: Provider, connectionId?: string): Promise<ProviderLaunchChoices>
  /** The provider a new conversation would start on. */
  usualProvider(): Provider | undefined
  now(): number
}

interface RunsOn extends ModelAndEffort {
  readonly provider: Provider
  readonly connectionId: string
}

/**
 * Makes the assistant that comes with the app: an ordinary agent, its standing rules and its one
 * conversation, recorded and not started. An assistant a person made themselves stays as it is.
 */
export class AssistantMaking {
  constructor(private readonly host: AssistantMakingHost) {}

  /** The new conversation, or null where nothing is set up that it could run on. */
  async make(): Promise<string | null> {
    const runsOn = await this.whatItRunsOn()
    if (runsOn === null) return null
    const slug = await this.itsAgent()
    const { door, newSessionId, store } = this.host.deps()
    const id = newSessionId()
    store.create({
      id,
      provider: runsOn.provider,
      connectionId: runsOn.connectionId,
      cwd: door.workingFolder(slug, undefined, runsOn.connectionId),
      approvalMode: store.defaultApprovalMode(),
      profileId: slug,
      model: runsOn.model,
      ...(runsOn.effort === null ? {} : { reasoningEffort: runsOn.effort }),
    })
    return id
  }

  /**
   * Its rules as this app has them now, unless somebody else wrote the ones that stand. Rules that
   * were emptied come back; an agent that never had any is a person's own and gets none.
   */
  async bringItsRulesUpToDate(conversation: string): Promise<void> {
    const slug = this.itsOwnAgent(conversation)
    if (slug === null) return
    const [stands] = this.rulesOf(slug)
    if (stands === undefined) return
    if (stands.text.trim() === '' || stands.by.who === 'the-app-itself')
      await this.writeItsRules(slug)
  }

  apart(conversation: string): AssistantApart {
    const agent = this.itsOwnAgent(conversation)
    return { conversation, ...(agent === null ? {} : { agent }) }
  }

  /** The agent of `conversation`, unless it has other conversations too: then it is one of many. */
  private itsOwnAgent(conversation: string): string | null {
    const { store } = this.host.deps()
    const profile = store.recordedOne(conversation)?.profileId ?? null
    const identity = profile === null ? null : store.agentIdentityOf(profile)
    if (identity === null) return null
    const hasOne = () =>
      store.conversationsPerIdentity().find((one) => one.identityId === identity.id)
        ?.conversations === 1
    return this.madeHere(identity.slug) || hasOne() ? identity.slug : null
  }

  /** Its first rules were written here, whatever became of them. */
  private madeHere(slug: string): boolean {
    return this.rulesOf(slug).at(-1)?.by.who === 'the-app-itself'
  }

  /** Every version of them, the newest first. */
  private rulesOf(slug: string): readonly OwnInstructionsVersion[] {
    return this.host.deps().store.ownInstructionsOf(slug).versions
  }

  /** The one made here before, else a new one under the first name nobody has. */
  private async itsAgent(): Promise<string> {
    const { store } = this.host.deps()
    for (let number = 1; ; number += 1) {
      const slug = number === 1 ? ITS_ROLE : `${ITS_ROLE}-${String(number)}`
      if (store.agentIdentityOf(slug) === null) {
        await this.host.createAgent(slug)
        try {
          await this.host.nameIt(slug, ITS_NAME)
          await this.writeItsRules(slug)
        } catch (error) {
          // The next press makes it, not one more beside it.
          this.host.removeAgent(slug)
          throw error
        }
        return slug
      }
      if (this.madeHere(slug)) return slug
    }
  }

  private async writeItsRules(slug: string): Promise<void> {
    const text = this.host.deps().assistantText?.() ?? ''
    const [stands] = this.rulesOf(slug)
    if (text === (stands?.text ?? '')) return
    const written = await this.host.writeRules(
      {
        profileSlug: slug,
        text,
        whoWroteIt: 'an-agent-direct',
        author: { profile: slug, name: PRODUCT_NAME },
        by: THE_APP_DID_IT,
        conversation: null,
        said: `They come with ${PRODUCT_NAME}.`,
        broughtBack: null,
        expectedVersion: stands?.version ?? 0,
      },
      this.host.now(),
    )
    if (written === null) throw new Error('The rules of the assistant could not be written.')
    // Nothing for the person to look at: they come with the app.
    await this.host.markSeen(slug, written.version, THE_APP_DID_IT)
  }

  /**
   * A provider that names a model for it goes first, where its sign-in is on this computer. Whether
   * that sign-in works is not waited for: its conversation says so if not. Else it starts where a
   * new conversation would, also where that has not answered, unless its server is away: it could
   * not move here later. Then on any other connection that is ready, then on one without an answer.
   * A saved key is paid by use, so it comes last.
   */
  private async whatItRunsOn(): Promise<RunsOn | null> {
    const { connections, keys } = this.host.deps().door
    for (const provider of OFFERED_PROVIDERS) {
      const byName = providerDescriptor(provider).assistantModelByName
      const connectionId = compatibilityConnectionId(provider, 'sign-in')
      if (byName !== null && connections.list(provider).some(({ id }) => id === connectionId))
        return { provider, connectionId, ...byName }
    }
    const usual = this.host.usualProvider()
    let notKnown: RunsOn | null = null
    let aKey: RunsOn | null = null
    for await (const [choices, startsHere] of this.whereItCouldRun(usual)) {
      const { auth, defaultConnectionId: connectionId, list, ready } = choices
      const pair = choices.defaultModelToSend ?? list.startsOn
      if (ready === false || connectionId === undefined || pair === null) continue
      const runsOn = { provider: list.provider, connectionId, ...pair }
      const isAway = auth.state === 'unknown' && auth.server !== undefined
      if (keys.saved(list.provider, connectionId).set) aKey ??= runsOn
      else if (ready || (startsHere && !isAway)) return runsOn
      else notKnown ??= runsOn
    }
    return notKnown ?? aKey
  }

  /**
   * Each provider where a new conversation would start on it, then on its other connections, and
   * whether a new conversation would start there of all places.
   */
  private async *whereItCouldRun(
    usual?: Provider,
  ): AsyncGenerator<readonly [ProviderLaunchChoices, boolean]> {
    for (const provider of new Set([...(usual ? [usual] : []), ...OFFERED_PROVIDERS])) {
      const choices = await this.host.launchChoices(provider)
      yield [choices, provider === usual]
      for (const { id } of choices.connections ?? [])
        if (id !== choices.defaultConnectionId)
          yield [await this.host.launchChoices(provider, id), false]
    }
  }
}
