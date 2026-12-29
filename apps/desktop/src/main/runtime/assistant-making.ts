import { additionalConnectionId, providerDescriptor, type Provider } from '@brobot2/shared'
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
      | 'currentOwnInstructionsOf'
      | 'defaultApprovalMode'
      | 'ownInstructionsOf'
      | 'recordedOne'
    >
  }
  createAgent(slug: string): Promise<unknown>
  writeRules(said: OwnInstructionsWrite, at: number): Promise<OwnInstructionsVersion | null>
  markSeen(slug: string, version: number, by: ActedBy): Promise<unknown>
  nameIt(slug: string, name: string): Promise<unknown>
  launchChoices(provider: Provider): Promise<ProviderLaunchChoices>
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

  /** Its rules as this app has them now, unless somebody else wrote the ones that stand. */
  async bringItsRulesUpToDate(conversation: string): Promise<void> {
    const slug = this.itsOwnAgent(conversation)
    if (slug === null) return
    const stands = this.host.deps().store.currentOwnInstructionsOf(slug)
    if (stands === null || stands.text.trim() === '' || stands.by.who === 'the-app-itself')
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
    const [first] = this.host.deps().store.ownInstructionsOf(slug).versions.slice(-1)
    return first?.by.who === 'the-app-itself'
  }

  /** The one made here before, else a new one under the first name nobody has. */
  private async itsAgent(): Promise<string> {
    const { store } = this.host.deps()
    for (let number = 1; ; number += 1) {
      const slug = number === 1 ? ITS_ROLE : `${ITS_ROLE}-${String(number)}`
      if (store.agentIdentityOf(slug) === null) {
        await this.host.createAgent(slug)
        await this.host.nameIt(slug, ITS_NAME)
        await this.writeItsRules(slug)
        return slug
      }
      if (this.madeHere(slug)) return slug
    }
  }

  private async writeItsRules(slug: string): Promise<void> {
    const { assistantText, store } = this.host.deps()
    const text = assistantText?.() ?? ''
    const stands = store.currentOwnInstructionsOf(slug)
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
    // Nothing for the person to look at: they come with the app.
    if (written !== null) await this.host.markSeen(slug, written.version, THE_APP_DID_IT)
  }

  /**
   * A provider that names a model for it goes first, then the one a new conversation would start
   * on. One whose standing is not known is taken only where none is ready.
   */
  private async whatItRunsOn(): Promise<RunsOn | null> {
    const usual = this.host.usualProvider()
    const named = OFFERED_PROVIDERS.filter((one) => providerDescriptor(one).assistantModelByName)
    let perhaps: RunsOn | null = null
    for (const provider of new Set([...named, ...(usual ? [usual] : []), ...OFFERED_PROVIDERS])) {
      const { defaultConnectionId, defaultModelToSend, list, ready } =
        await this.host.launchChoices(provider)
      if (ready === false || defaultConnectionId === undefined) continue
      const byName =
        additionalConnectionId(provider, defaultConnectionId) === undefined
          ? providerDescriptor(provider).assistantModelByName
          : null
      const pair = byName ?? defaultModelToSend ?? list.startsOn
      if (pair === null) continue
      const runsOn = { provider, connectionId: defaultConnectionId, ...pair }
      if (ready) return runsOn
      perhaps ??= runsOn
    }
    return perhaps
  }
}
