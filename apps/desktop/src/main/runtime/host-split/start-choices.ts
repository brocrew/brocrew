import type { Provider, ProviderConnection } from '@brobot2/shared'
import { ProviderConnectionUnavailable } from '../../providers/index'
import type { ModelCatalogues } from '../../models/catalogues'
import { PROVIDER_NAME, type ConversationStartChoice } from '../../../shared/runtime-ipc'
import type { RuntimeHostDeps } from '../host-dependencies'
import { missingStartChoices, refuse, type SpawnRefusal } from '../spawn-rails'
import {
  connectionModelsSaid,
  connectionsSaid,
  type ConnectionForAgents,
} from '../connections-said'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import { aModelTheListDoesNotHold } from '../../models/model-rails'

/** What StartChoices reaches in RuntimeHost, each read only when called. */
interface StartChoicesHost {
  modelCatalogues(): ModelCatalogues
  connectionsForAgents(reader?: string): readonly ConnectionForAgents[]
  runsNow(conversation: string): boolean
  theProviderOfConversation(conversation: string): Provider | null
  profileOf(conversation: string): string | null
  theConnectionNamed(
    requested: string,
    named: Provider | null,
    preferred: Provider | null,
    reader?: string,
  ): ProviderConnection
}

/** The connections and models a refusal lists, and the pair a first message names for a start. */
export class StartChoices {
  constructor(
    private readonly deps: () => RuntimeHostDeps,
    private readonly host: StartChoicesHost,
  ) {}

  connectionChoices(reader?: string): readonly string[] {
    return connectionsSaid(this.host.connectionsForAgents(reader))
  }

  /** The connection a new service names, on the provider its record says or `fallback`. */
  connectionNamed(id: string, fallback: Provider | null, reader?: string): ProviderConnection {
    const recorded = this.deps().door.recorded()
    const provider = recorded.find((one) => one.id === id)?.provider ?? null
    return this.host.theConnectionNamed(id, provider, fallback, reader)
  }

  modelChoices(connectionId?: string): readonly string[] {
    const provider = this.deps()
      .door.recorded()
      .find((one) => one.id === connectionId)?.provider
    const lists = this.host.modelCatalogues().theListsAsLastRead(provider, connectionId)
    return Object.entries(lists).map(
      ([provider, rows]) =>
        `${PROVIDER_NAME[provider as Provider]}: ${rows.map((row) => row.id).join(', ') || 'none'}`,
    )
  }

  async launchChoicesForGive(giver: string) {
    const connections = this.host.connectionsForAgents(giver)
    const lists = await Promise.all(
      connections.map(async ({ id, name, provider, status }) => {
        const label = `${name} (${id})`
        if (status.state === 'absent' || status.state === 'stale') {
          return { problem: `The model list is unavailable for ${label}.` }
        }
        const list = await this.host.modelCatalogues().listForRefusal(provider, id)
        if (list.notAsked === null) {
          return { models: connectionModelsSaid({ id, name }, list.rows) }
        }
        return {
          problem:
            list.notAsked.reason === 'refused' && list.notAsked.tooSlow
              ? `The model list could not be read in time for ${label}.`
              : `The model list is unavailable for ${label}.`,
        }
      }),
    )
    return {
      connections: connectionsSaid(connections),
      models: lists.flatMap(({ models }) => (models === undefined ? [] : [models])),
      modelListProblems:
        connections.length === 0
          ? ['Model lists are unavailable.']
          : lists.flatMap(({ problem }) => (problem === undefined ? [] : [problem])),
    }
  }

  /** The pair a first message to a conversation with no model names, or the refusal listing the choices. */
  async firstChoiceForMessage(
    conversation: string,
    names: Partial<ConversationStartChoice>,
    sender: string,
  ): Promise<{ choice?: ConversationStartChoice } | { refusal: SpawnRefusal }> {
    const row = this.deps().store.findLive(conversation)
    if (this.host.runsNow(conversation) || row?.model !== null) return {}
    if (names.connectionId === undefined || names.model === undefined) {
      return {
        refusal: refuse('name-the-connection-and-model', {
          continuing: true,
          sendingMessage: true,
          missing: missingStartChoices(names),
          connections: this.connectionChoices(sender),
          models: this.modelChoices(names.connectionId),
        }),
      }
    }
    const provider = this.host.theProviderOfConversation(conversation)
    try {
      const connection = this.host.theConnectionNamed(
        names.connectionId,
        provider,
        provider,
        sender,
      )
      // A model its connection's list does not hold is refused here, with the lists, and not left
      // to fail after the message is held. A list that could not be read judges nothing.
      const list =
        provider === null
          ? null
          : await this.host
              .modelCatalogues()
              .theListFor(
                provider,
                this.host.profileOf(conversation) ?? DEFAULT_PROFILE_ID,
                connection.id,
              )
      if (list !== null && aModelTheListDoesNotHold(list, names.model)) {
        return {
          refusal: refuse('name-the-connection-and-model', {
            continuing: true,
            sendingMessage: true,
            missing: ['model'],
            connections: this.connectionChoices(sender),
            models: this.modelChoices(connection.id),
          }),
        }
      }
      return {
        choice: {
          connectionId: connection.id,
          model: names.model,
          ...(names.effort === undefined ? {} : { effort: names.effort }),
        },
      }
    } catch (error) {
      if (!(error instanceof ProviderConnectionUnavailable)) throw error
      return { refusal: refuse('malformed-request', { problems: [error.message] }) }
    }
  }
}
