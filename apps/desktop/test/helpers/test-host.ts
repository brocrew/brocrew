import type { HostedSession } from '../../src/main/runtime/host-split/hosted-session'
import '../../../../packages/runtime/test/helpers/runtimes-with-no-host'
import type { AgentRuntime } from '@brobot2/runtime'
import type { LoginRenewalOperations } from '@brobot2/runtime/provider-module'
import { compatibilityConnectionId, type Provider, type ProviderConnection } from '@brobot2/shared'
import {
  preparedOnARenewedLogin,
  programLoginOver,
  type DoorOfTheHost,
  type HostDoor,
  type ProviderAuthOps,
} from '../../src/main/providers/index'
import {
  RuntimeHost as ProductRuntimeHost,
  type RuntimeHostDeps,
} from '../../src/main/runtime/runtime-host'
import type { AgentDoor, AgentFolderOps } from '../../src/main/agent-launch'
import { sessionSpeakingAs } from '../../src/main/runtime/conversation-caller'
import { DEFAULT_PROFILE_ID } from '../../src/main/profiles'
import { aDoor, agentDoorFor, keysOver, ownStandingOver, type KeyPieces } from './a-door'

export * from '../../src/main/runtime/runtime-host'

/**
 * The host's dependencies as a test writes them: a door, or the two pieces one is made from, and the
 * folder work the door does for a start.
 */
export type TestHostDeps = Omit<RuntimeHostDeps, 'door' | 'createRuntime' | 'prepareProviderHome'> &
  AgentFolderOps &
  KeyPieces & {
    door?: DoorOfTheHost | AgentDoor
    providerAuth?: ProviderAuthOps
    createRuntime?(provider: Provider): AgentRuntime
    prepareProviderHome?(
      provider: Provider,
      profileId: string,
      connectionId?: string,
    ): string | Promise<string>
    loginRenewal?(provider: Provider): LoginRenewalOperations | undefined
    /** The saved connections of the door made here; each provider's sign-in when left out. */
    records?: readonly ProviderConnection[]
    /** Whether a conversation with nothing picked runs on the provider's built-in key. */
    keyWhenUnasked?(provider: Provider): boolean
  }

function builtInRecords(methods: readonly ('sign-in' | 'api-key')[]): ProviderConnection[] {
  return (['claude', 'codex'] as const).flatMap((provider) =>
    methods.map((authMethod) => ({
      id: compatibilityConnectionId(provider, authMethod),
      provider,
      name: authMethod,
      authMethod,
      credentialSource: authMethod === 'api-key' ? 'provider-api-key' : 'provider-sign-in',
      enabled: true,
    })),
  )
}

/** A door whose launch is the test's own home preparation and runtime. */
export function doorOver(deps: TestHostDeps): HostDoor & DoorOfTheHost {
  const records =
    deps.records ?? (deps.keyWhenUnasked ? builtInRecords(['sign-in', 'api-key']) : undefined)
  const door: HostDoor = aDoor(() => '', records)
  function recordOf(connectionId: string): ProviderConnection {
    const record = door.recorded().find((one) => one.id === connectionId)
    if (!record) throw new Error('The selected connection is unavailable')
    return record
  }
  const keys = keysOver(() => door.recorded(), deps, deps.now)
  return {
    ...door,
    keys,
    runsOnTheProgramLogin: (provider, connectionId) =>
      connectionId === undefined
        ? !keys.saved(provider).set
        : recordOf(connectionId).authMethod !== 'api-key',
    ...(deps.providerAuth === undefined
      ? {}
      : { programLogin: programLoginOver(deps.providerAuth) }),
    chosen: (provider, recorded) =>
      door.chosen(
        provider,
        recorded === undefined && deps.keyWhenUnasked?.(provider)
          ? compatibilityConnectionId(provider, 'api-key')
          : recorded,
      ),
    ownStanding: ownStandingOver({ ...door, keys }, deps.apiKeys),
    launch: async (
      connectionId: string,
      profileId: string,
      owned?: Parameters<DoorOfTheHost['launch']>[2],
    ) => {
      const record = recordOf(connectionId)
      const { provider } = record
      const renewal = record.authMethod === 'api-key' ? undefined : deps.loginRenewal?.(provider)
      const { home, loginRenewed } = await preparedOnARenewedLogin(
        renewal,
        async () => deps.prepareProviderHome!(provider, profileId),
        owned,
      )
      const runtime = deps.createRuntime!(provider)
      return { folder: home, runtime, revision: 0, loginRenewed, renewal }
    },
  }
}

/** What a host was built over, as it stands now: a test may swap its door after the host is made. */
function builtOver(host: ProductRuntimeHost): RuntimeHostDeps & { readonly door: AgentDoor } {
  return Reflect.get(host, 'deps') as RuntimeHostDeps & { readonly door: AgentDoor }
}

/** The product's host, behind a door. A test imports this one in place of it. */
export class RuntimeHost extends ProductRuntimeHost {
  /** A test of the refusal itself sets this, so a give or a start reaches the host exactly as written. */
  theGiveIsAsWritten?: boolean

  constructor(deps: TestHostDeps) {
    const door = agentDoorFor(deps.door ?? doorOver(deps), deps)
    super({ ...deps, door })
  }

  /** Read the prepared footer without staging a provider input. */
  async factsForTheTurnBlock(session: { id: string }, currentPiece: string | null) {
    return (await this['prepareTurnBlock'](session as HostedSession, currentPiece)).facts
  }

  /**
   * A give that starts a new conversation and names no connection or model carries what an agent
   * would name: the connection a start takes unasked, and the model the list shows first.
   */
  override giveWork(
    input: unknown,
    by: Parameters<ProductRuntimeHost['giveWork']>[1],
  ): ReturnType<ProductRuntimeHost['giveWork']> {
    const asked =
      typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : null
    // A give that needs nothing carried reaches the host in the tick it was made, as in the product.
    if (
      this.theGiveIsAsWritten ||
      asked === null ||
      asked['to'] !== 'new' ||
      (asked['connectionId'] !== undefined && asked['model'] !== undefined)
    ) {
      return super.giveWork(input, by)
    }
    return (async () => {
      const profile = typeof asked['profile'] === 'string' ? asked['profile'] : ''
      const speaker = sessionSpeakingAs(by)
      const { store, door } = builtOver(this)
      const named = typeof asked['model'] === 'string' ? asked['model'] : ''
      const provider: Provider =
        (asked['provider'] as Provider | undefined) ??
        store.providerOf(profile) ??
        (speaker === null ? null : (store.recordedOne(speaker)?.provider ?? null)) ??
        (named.startsWith('gpt') ? 'codex' : 'claude')
      const connectionId = (asked['connectionId'] as string | undefined) ?? door.chosen(provider).id
      if (asked['model'] !== undefined) return super.giveWork({ ...asked, connectionId }, by)
      const list = await this.modelList(provider, DEFAULT_PROFILE_ID, connectionId)
      const shown =
        list.lastPicked ??
        list.startsOn ??
        (() => {
          const row = list.models.find((one) => one.isDefault === true) ?? list.models[0]
          return row === undefined ? null : { model: row.id, effort: null }
        })()
      return super.giveWork(
        { ...asked, connectionId, ...(shown === null ? {} : { model: shown.model }) },
        by,
      )
    })()
  }

  /**
   * A start that names no connection or model takes what the New conversation form would show and
   * send: the connection a start takes unasked, and the last pick or the provider's default row.
   */
  override async createSession(
    input: Parameters<ProductRuntimeHost['createSession']>[0],
    ...rest: Parameters<ProductRuntimeHost['createSession']> extends [unknown, ...infer Rest]
      ? Rest
      : never
  ): ReturnType<ProductRuntimeHost['createSession']> {
    if (this.theGiveIsAsWritten) return super.createSession(input, ...rest)
    const connectionId = input.connectionId ?? builtOver(this).door.chosen(input.provider).id
    if (input.model !== undefined) return super.createSession({ ...input, connectionId }, ...rest)
    const list = await this.modelList(input.provider, DEFAULT_PROFILE_ID, connectionId)
    const shown =
      list.lastPicked ??
      list.startsOn ??
      (() => {
        const row = list.models.find((one) => one.isDefault === true) ?? list.models[0]
        return row === undefined ? null : { model: row.id, effort: null }
      })()
    return super.createSession(
      {
        ...input,
        connectionId,
        ...(shown === null ? {} : { model: shown.model }),
        ...(shown?.effort == null || input.reasoningEffort !== undefined
          ? {}
          : { reasoningEffort: shown.effort }),
      },
      ...rest,
    )
  }
}
