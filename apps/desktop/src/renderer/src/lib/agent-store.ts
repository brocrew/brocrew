import type { AgentModelChoice } from '../../../shared/model-choice-contracts'
import type { ClientAgentApi } from '../../../shared/client-agent-api'
import { ref, type Ref } from 'vue'
import type { AgentInstructionsReading } from '../../../shared/own-instructions'
import type { RulesBaseline } from '../../../shared/agent-rules'
import type {
  AgentIdentities,
  AgentIdentity,
  AnswerAck,
  NewAgent,
  Provider,
} from '../../../shared/runtime-ipc'
import { agentName } from '../../../shared/runtime-ipc'

import type { ExternalMcpServerReach } from '../../../shared/external-mcp'
import { HOLDING_SAYS, type ItsProvider, type StartedOn } from '../../../shared/agent-roster'
import { readableError } from './session-record'
import { HOW_TO_CREATE_AN_AGENT } from './where-agents-are-created'

/**
 * Identities are database rows, not provider-home folders. Folders with no row are
 * reported in AgentIdentities.foldersWithoutARow.
 */
export interface AgentStore {
  /** What the last read said, or null. See {@link AgentStore.loaded} for what null cannot say. */
  readonly identities: Readonly<Ref<AgentIdentities | null>>
  /** Whether any read has finished, so a null `identities` is either not read yet or refused. */
  readonly loaded: Readonly<Ref<boolean>>
  readonly loadError: Readonly<Ref<string | null>>
  /** Safe to call again; the answer that arrives last wins. */
  load(): Promise<void>
  /**
   * Answers a sentence to show, or null. Can take seconds: the host asks the server what it
   * offers before writing, so show progress.
   */
  registerExternalMcp(said: {
    name: string
    url: string
    /** Not defaulted here; the form sets the default where a person can see it. */
    reach: ExternalMcpServerReach
  }): Promise<string | null>
  /** Answers a sentence to show, or null. A server that was already gone is not a refusal. */
  removeExternalMcp(serverId: string): Promise<string | null>
  /**
   * `null` hands the identity back to the app's fallback. On success `cleared` is the model
   * choice the provider change cleared, or null when none was.
   */
  chooseProviderFor(
    profileId: string,
    provider: Provider | null,
  ): Promise<
    | { readonly ok: true; readonly cleared: AgentModelChoice | null }
    | { readonly ok: false; readonly reason: string }
  >
  /** `null` clears the name. Answers the refusal sentence, or null when it wrote. */
  renameTo(profileId: string, displayName: string | null): Promise<string | null>
  /** Null when the read failed. Not kept in store state: only an open sheet draws it. */
  instructionsFor(profileId: string): Promise<AgentInstructionsReading | null>
  /**
   * Answers the refusal sentence, or null when it wrote. `broughtBack` is the version a
   * revert restores.
   */
  instruct(
    profileId: string,
    text: string,
    broughtBack?: number,
    baseline?: RulesBaseline,
  ): Promise<string | null>
  /** Answers the host's ack. A call that failed is a refusal that leaves the ask open. */
  decideInstruction(askId: string, approve: boolean): Promise<AnswerAck>
  /**
   * Approve or refuse one agent's request to register an MCP server. Answers the host's answer: a
   * press it took or refused, with its sentence. A call that failed is a refusal that leaves the
   * request open, since nothing is known to have been decided.
   */
  decideMcpServerRequest(requestId: string, approve: boolean): Promise<AnswerAck>
  /** `{ held }`, where `held: null` means no choice was made; `null` when the read failed. */
  modelChoiceFor(profileId: string): Promise<{ readonly held: AgentModelChoice | null } | null>
  /**
   * `{ ok: false }` carries the door's reason, or readableError's sentence when the call threw.
   * No load(): the model choice is not on AgentIdentity.
   */
  chooseModelFor(
    profileId: string,
    choice: AgentModelChoice | null,
  ): Promise<
    | { readonly ok: true; readonly held: AgentModelChoice | null }
    | { readonly ok: false; readonly reason: string }
  >
  /**
   * Answers a sentence to show, or null. The door reports what holds the identity as data,
   * so that refusal is worded here from HOLDING_SAYS.
   */
  remove(profileId: string): Promise<string | null>
  /**
   * Answers a sentence to show, or null. The host throws on a refusal, including a taken name.
   */
  create(said: NewAgent): Promise<string | null>
  /** Answers the refusal sentence, or null. App-wide: app_policy is a single row. */
  setApprovalDefault(mode: 'ask' | 'auto'): Promise<string | null>
}

/** One identity out of the last read, by folded slug, or null. */
export function identityIn(list: AgentIdentities | null, slug: string): AgentIdentity | null {
  return list?.identities.find((identity) => identity.slug === slug) ?? null
}

/**
 * Agents whose conversations ran on more than one provider and that have no saved
 * provider; a person must choose one.
 */
export function providersNotChosenIn(
  list: AgentIdentities | null,
): readonly { readonly slug: string; readonly startedOn: StartedOn }[] {
  return (list?.use ?? []).flatMap((use) =>
    use.runsOn.from === 'its-conversations-differ'
      ? [{ slug: use.slug, startedOn: use.runsOn.startedOn }]
      : [],
  )
}

/** The provider one agent runs on, and what says so, out of the last read; null while unread. */
export function runsOnIn(list: AgentIdentities | null, slug: string): ItsProvider | null {
  return list?.use.find((use) => use.slug === slug)?.runsOn ?? null
}

/**
 * The provider a person-started launch runs on: what the person asked for, else the
 * identity's own provider (none when its conversations differ), else `fallback`. A give
 * resolves its own order in spawn-rails.ts.
 * @param list the last roster read, or null while nobody has asked
 * @param slug the identity the launch will run as, folded
 * @param fallback what to answer when that identity has said nothing
 * @param asked what the person chose on the surface that will launch, or null
 */
export function providerForALaunch(
  list: AgentIdentities | null,
  slug: string,
  fallback: Provider,
  asked: Provider | null = null,
): Provider {
  return asked ?? runsOnIn(list, slug)?.provider ?? fallback
}

export function createAgentStore(bridge: ClientAgentApi): AgentStore {
  const identities = ref<AgentIdentities | null>(null)
  const loaded = ref(false)
  const loadError = ref<string | null>(null)

  /** readableError strips Electron's "Error invoking remote method" wrapper from a rejection. */
  const sentence = (error: unknown): string => readableError(error)

  const load = async (): Promise<void> => {
    try {
      identities.value = await bridge.agentIdentities()
      loadError.value = null
    } catch (error) {
      // The list is left as it was on failure: a failed read has not learned there are none.
      loadError.value = sentence(error)
    } finally {
      // ⚠️ In `finally`, so a failed read still counts as ASKED — otherwise a surface waiting on
      // `loaded` waits for ever on the one path where something has gone wrong.
      loaded.value = true
    }
  }

  // Keep the saved row visible if the refresh fails; replacing by slug preserves its order.
  const patchAndRefresh = async (saved: AgentIdentity): Promise<void> => {
    const held = identities.value
    if (held !== null) {
      identities.value = {
        ...held,
        identities: held.identities.map((one) => (one.slug === saved.slug ? saved : one)),
      }
    }
    await load()
  }

  return {
    identities,
    loaded,
    loadError,
    load,

    async chooseProviderFor(profileId, provider) {
      try {
        const saved = await bridge.setAgentProvider({ profileId, provider })
        // Null: this identity has no row.
        if (saved === null) {
          return {
            ok: false,
            reason: `No agent called ${profileId}. ${HOW_TO_CREATE_AN_AGENT}`,
          }
        }
        await patchAndRefresh(saved)
        // What this write cleared, not a re-read that another window may have changed.
        return { ok: true, cleared: saved.modelChoiceCleared }
      } catch (error) {
        return { ok: false, reason: sentence(error) }
      }
    },

    async renameTo(profileId, displayName) {
      try {
        const saved = await bridge.setAgentDisplayName({ profileId, displayName })
        if (saved === null) {
          return `No agent called ${profileId}.`
        }
        await patchAndRefresh(saved)
        return null
      } catch (error) {
        return sentence(error)
      }
    },

    async instructionsFor(profileId) {
      try {
        return await bridge.agentInstructions({ profileId })
      } catch {
        // Null, not a throw, so the sheet can show that it could not read.
        return null
      }
    },

    async instruct(profileId, text, broughtBack, baseline) {
      try {
        const saved = await bridge.instructAgent({
          profileId,
          text,
          broughtBack,
          ...(baseline === undefined
            ? {}
            : {
                baseline: {
                  expectedVersion: baseline.expectedVersion,
                },
              }),
        })
        // Null is any refused write: a newer version was saved since `baseline`, or the identity is
        // gone. The sheet reads again after a refusal, so the latest rules are on screen.
        if (saved === null) {
          return "These rules weren't saved. Read the latest rules before trying again."
        }
        // No patch or re-read: rules are not on AgentIdentity.
        return null
      } catch (error) {
        return sentence(error)
      }
    },

    async decideInstruction(askId, approve) {
      try {
        return await bridge.decideInstruction({ askId, approve })
      } catch (error) {
        return { outcome: 'refused', reason: sentence(error), stillOpen: true }
      }
    },

    async decideMcpServerRequest(requestId, approve) {
      try {
        return await bridge.decideMcpServerRequest({ requestId, approve })
      } catch (error) {
        return { outcome: 'refused', reason: sentence(error), stillOpen: true }
      }
    },

    async modelChoiceFor(profileId) {
      try {
        return { held: await bridge.agentModelAndEffort({ profileId }) }
      } catch {
        return null
      }
    },

    async chooseModelFor(profileId, choice) {
      try {
        // Project the draft into explicit wire fields; a clear keeps the same three nulls.
        const saved = await bridge.setAgentModelAndEffort({
          profileId,
          provider: choice?.provider ?? null,
          model: choice?.model ?? null,
          effort: choice?.effort ?? null,
          ...(choice?.connectionId === undefined ? {} : { connectionId: choice.connectionId }),
        })
        return saved.ok ? { ok: true, held: saved.choice } : { ok: false, reason: saved.reason }
      } catch (error) {
        return { ok: false, reason: sentence(error) }
      }
    },

    async remove(profileId) {
      // Named before the removal: after the re-read the row is gone.
      const called = agentName(profileId, identities.value?.identities ?? null)
      try {
        const went = await bridge.removeAgent({ profileId })
        if (!went.ok) {
          if (went.rail === 'no-such-agent') {
            return `No agent called ${profileId}.`
          }
          return `${called} cannot be removed yet: ${went.held
            .map((why) => HOLDING_SAYS[why])
            .join('; ')}.`
        }
        // Re-read rather than spliced: the database orders the list. A failed re-read still means
        // the row is gone, so say that instead of returning the load error.
        await load()
        if (loadError.value !== null) {
          return `${called} removed. Reopen Team to refresh.`
        }
        return null
      } catch (error) {
        return sentence(error)
      }
    },

    async create(said) {
      try {
        // Rebuilt rather than forwarded, so the preload gets only a literal this store built.
        const created = await bridge.createAgent({
          slug: said.slug,
          displayName: said.displayName,
          provider: said.provider,
          ...(said.asAService === true ? { asAService: true as const } : {}),
        })
        // Re-read: the database orders identities. load() swallows its own error, so a failed
        // re-read is reported here.
        await load()
        if (loadError.value !== null) {
          // Named from the row main wrote, which may hold a name main chose for a blank one.
          return `${agentName(created.slug, [created])} created. Reopen Team to refresh.`
        }
        return null
      } catch (error) {
        return sentence(error)
      }
    },

    async registerExternalMcp(said) {
      try {
        // Rebuilt for create's reason: the fields come off Vue refs.
        await bridge.registerExternalMcpServer({
          name: said.name,
          url: said.url,
          reach: said.reach,
        })
        // Re-read: the database orders servers. A failed re-read is reported, not passed off as
        // success.
        await load()
        if (loadError.value !== null) {
          return `${said.name} registered. Reopen the list to refresh.`
        }
        return null
      } catch (error) {
        return sentence(error)
      }
    },

    async removeExternalMcp(serverId) {
      try {
        await bridge.removeExternalMcpServer({ serverId })
        // `false` (already gone) is not a refusal.
        await load()
        if (loadError.value !== null) {
          return 'Tools removed. Reopen the list to refresh.'
        }
        return null
      } catch (error) {
        return sentence(error)
      }
    },

    async setApprovalDefault(mode) {
      try {
        const now = await bridge.setDefaultApprovalMode({ mode })
        // Use the stored default. A write that did not take can still read back 'ask'.
        const held = identities.value
        if (held !== null) {
          identities.value = {
            ...held,
            defaultApprovalMode: now.defaultApprovalMode,
            defaultApprovalModeChosen: true,
          }
        }
        return null
      } catch (error) {
        return sentence(error)
      }
    },
  }
}
