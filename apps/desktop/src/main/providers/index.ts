/// <reference types="electron-vite/node" />

import type { AgentRuntime } from '@brobot2/runtime'
import { withWorkerMemory } from '../worker-memory'
import { CLAUDE_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/claude'
import { CODEX_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/codex'

import {
  providerRecord,
  PROVIDER_DESCRIPTORS,
  type Provider,
  type ProviderConnection,
  type ProviderDescriptor,
  SUPPORTED_PROVIDERS,
  compatibilityConnectionId,
} from '@brobot2/shared'
import { createClaudeModule, type ClaudeProgramSeams } from './claude'
import {
  claudeAuth,
  claudeConnectionInputs,
  codexAuth,
  codexConnectionInputs,
  codexHomeStrategy,
  prepareCodexLaunch,
  type CodexAuthSeams,
  type CodexConnectionDesktopSeams,
  type CodexConnectionSeams,
  type CodexHomeSeams,
  claudeHomeStrategy,
  loginReaders,
  prepareClaudeLaunch,
  reachedByTheProgramLogin,
  ownStandingOf,
  type SavedKeys,
  type OwnStanding,
  type ClaudeAuthSeams,
  type ClaudeConnectionDesktopSeams,
  type ClaudeConnectionSeams,
  type ClaudeHomeSeams,
  type ClaudeRuntimeConnectionSeams,
  type ComposedConnections,
  type ConnectionKeys,
  type KeyAnswer,
  ProviderConnectionUnavailable,
  unrecordedRanOn,
  type Unrecorded,
  claimedProgramLogin,
  weighedSignInCheck,
  type AdmittedSignIn,
  type ProgramLogin,
} from '../connections'
import { prepareStateHome } from './home'
import { createCodexModule, writeCodexSettings, type CodexRuntimeSeams } from './codex'
import { claudeDesktopInputs, type ClaudeProgramDesktopSeams } from './claude/desktop'
import { codexDesktopInputs, type CodexDesktopSeams } from './codex/desktop'
import type { DesktopProviderContext } from './desktop-context'
import { orderedProgramVersions } from './program-policy'
import type { ProviderAuthOps } from './auth-operations'
import type {
  HomeAuthOperations,
  ProviderHomePaths,
  ProviderModule,
  ProviderModules,
  ProviderConnectionOperations,
  ProvisionHome,
} from './module'

export type { ProviderModules } from './module'
export type { KeyAnswer }

/**
 * The door as the host takes it: {@link createProviderDoor}'s operations and what the host asks of
 * recorded connections.
 *
 * Records are still whole: app core branches on how a connection signs in, and the screens' list
 * reads it. They narrow when those branches go.
 *
 * It will grow. Still outside it, each to get a member here, move behind the door or go: the
 * revision a model list is keyed on before a launch; login renewal (renew, a rejected one, its
 * label and continuation words, and a launch saying it renewed); saved-key reads (unreadable,
 * saved when, still the same key); sign-in copy, probe and whether one is held; the times
 * sign-ins changed; and the metadata update.
 */
export type HostDoor = ReturnType<typeof createProviderDoor> & {
  /**
   * The connection a launch runs on: the recorded one, or what a new conversation with none picked
   * is given. A conversation recorded with none (`null`) is refused as unavailable.
   */
  chosen(provider: Provider, recorded?: string | null): ProviderConnection
  /** A removed connection something still records. */
  removed(provider: Provider, connectionId: string): ProviderConnection | undefined
  /** Every saved connection. */
  recorded(): readonly ProviderConnection[]
  /**
   * Whether what is done about the program's own login, its copy in an agent's folder above all,
   * applies to this connection. None named asks for what runs unasked.
   */
  runsOnTheProgramLogin(provider: Provider, connectionId?: string): boolean
  /** The gestures on the program's own login; absent where the build has none. */
  readonly programLogin?: ProgramLogin
  /**
   * The provider's connections that a change to the program's own login reaches: a login moved,
   * refused or working. It says nothing about the ones left out.
   */
  reachedByTheProgramLogin(provider: Provider): ReadonlySet<string>
  /**
   * Where a connection stands by what Connections itself knows; `null` where it has nothing of its
   * own to say and the program's check answers. A caller shows the answer and reads nothing else
   * from there being one. It goes when the connection list's own status carries this.
   */
  ownStanding(connectionId: string): Promise<OwnStanding> | null
  /** What a conversation from before connections were recorded ran on. */
  unrecorded(provider: Provider): Unrecorded
  /** The key commands. */
  readonly keys: ConnectionKeys
}

/** The part of the door the host takes today. */
export type DoorOfTheHost = Pick<
  HostDoor,
  | 'chosen'
  | 'removed'
  | 'recorded'
  | 'runsOnTheProgramLogin'
  | 'programLogin'
  | 'reachedByTheProgramLogin'
  | 'ownStanding'
  | 'unrecorded'
  | 'keys'
> & {
  readonly connections: Pick<HostDoor['connections'], 'list' | 'kinds' | 'update' | 'remove'>
  /**
   * A start on one connection. With `owned`, a login that needs renewing is renewed first, inside a
   * launch the caller owns so a quit reaches it; without it nothing is renewed.
   */
  launch(
    connectionId: string,
    profileId: string,
    owned?: OwnedRun,
  ): Promise<{
    readonly runtime: AgentRuntime
    readonly folder: string
    readonly revision: number
    readonly loginRenewed?: boolean
    /** How this connection's login is renewed, for a rejected turn and its reopen; a key has none. */
    readonly renewal?: HomeAuthOperations['renewal']
  }>
}

type OwnedRun = <T>(what: string, run: () => T | Promise<T>) => Promise<T>

/** A launch's preparation, on a renewed login where there is a renewal and a run to own it. */
export async function preparedOnARenewedLogin(
  renewal: HomeAuthOperations['renewal'],
  prepare: () => Promise<string>,
  owned: OwnedRun | undefined,
): Promise<{ readonly home: string; readonly loginRenewed: boolean }> {
  if (renewal === undefined || owned === undefined) {
    return { home: await prepare(), loginRenewed: false }
  }
  return renewal.prepare(prepare, () => owned(renewal.launchLabel, renewal.renew))
}

/**
 * That part over the bound modules: a launch runs the module's own preparation for the connection.
 */
export function doorOverModules(
  modules: ProviderModules,
  {
    list,
    kinds,
    update,
    remove,
    keys: keyCommands,
  }: DoorOfTheHost['connections'] & { readonly keys: ConnectionKeys },
  removed: (provider: Provider, connectionId: string) => ProviderConnection | undefined,
  revision: (provider: Provider, connectionId: string) => number,
  keys: SavedKeys,
): DoorOfTheHost {
  const bound = (provider: Provider) => {
    const connections = modules[provider].connections
    if (!connections) throw new Error('Provider connection services were not bound')
    return connections
  }
  const recorded = () =>
    Object.values(modules).flatMap((module) => module.connections?.list() ?? [])
  // How a connection signs in never changes under its id, so one that was found is not read again:
  // the host asks on every turn.
  const keyed = new Map<string, boolean>()
  const runsOnAKey = (connectionId: string): boolean | undefined => {
    const known = keyed.get(connectionId)
    if (known !== undefined) return known
    const record =
      recorded().find((one) => one.id === connectionId) ??
      SUPPORTED_PROVIDERS.map((provider) => removed(provider, connectionId)).find(Boolean)
    if (record) {
      keyed.set(connectionId, record.authMethod === 'api-key')
      return record.authMethod === 'api-key'
    }
    for (const provider of SUPPORTED_PROVIDERS)
      for (const method of ['sign-in', 'api-key'] as const)
        if (connectionId === compatibilityConnectionId(provider, method))
          return method === 'api-key'
    return undefined
  }
  const unaskedId = (provider: Provider): string | undefined => {
    try {
      return bound(provider).resolve().id
    } catch {
      // A provider whose own choice cannot be read marks none.
      return undefined
    }
  }
  return {
    connections: {
      list: (provider) => {
        const unasked = new Map<Provider, string | undefined>()
        const defaultOf = (of: Provider) => {
          if (!unasked.has(of)) unasked.set(of, unaskedId(of))
          return unasked.get(of)
        }
        return list(provider).map((one) =>
          one.id === defaultOf(one.provider) ? { ...one, isDefault: true } : one,
        )
      },
      kinds,
      update,
      remove,
    },
    keys: keyCommands,
    ownStanding: (connectionId) =>
      ownStandingOf(
        recorded().find((one) => one.id === connectionId) ??
          SUPPORTED_PROVIDERS.map((provider) => removed(provider, connectionId)).find(Boolean),
        keys,
        keyCommands.refusals,
      ),
    reachedByTheProgramLogin: (provider) => reachedByTheProgramLogin(bound(provider).list()),
    chosen: (provider, connectionId) => {
      // A conversation recorded with no connection names none to run on.
      if (connectionId === null) throw new ProviderConnectionUnavailable()
      return bound(provider).resolve(connectionId)
    },
    removed,
    recorded,
    runsOnTheProgramLogin: (provider, connectionId) =>
      connectionId === undefined
        ? !keyCommands.saved(provider).set
        : runsOnAKey(connectionId) !== true,
    programLogin: programLoginOver(providerAuthFromModules(modules)),
    unrecorded: (provider) =>
      unrecordedRanOn(
        provider,
        (id) => bound(provider).resolve(id),
        keys.status(provider, compatibilityConnectionId(provider, 'api-key')).setAt,
      ),
    async launch(connectionId, profileId, owned) {
      const record = recorded().find((one) => one.id === connectionId)
      if (!record) throw new ProviderConnectionUnavailable()
      const connection = bound(record.provider).resolve(connectionId)
      const at = revision(record.provider, connectionId)
      const module = modules[record.provider]
      let runtime: AgentRuntime | undefined
      const renewal = runsOnAKey(connectionId) ? undefined : module.auth.renewal
      const { home, loginRenewed } = await preparedOnARenewedLogin(
        renewal,
        async () => {
          const prepared = await module.prepareLaunch(profileId, connection)
          runtime = prepared.runtime
          return prepared.home
        },
        owned,
      )
      return { runtime: runtime!, folder: home, revision: at, loginRenewed, renewal }
    },
  }
}

/**
 * The door to connections for the screens and app core: the connection operations, and a launch on
 * one connection. Preparing a connection stays behind it.
 */
export function createProviderDoor(
  modules: Readonly<Record<Provider, Pick<ProviderModule, 'runtimeFor'>>>,
  connections: ComposedConnections,
) {
  const { list, kinds, add, update, remove, signIn, check } = connections
  return {
    connections: { list, kinds, add, update, remove, signIn, check },
    async launch(connectionId: string, profileId: string) {
      const provider = connections.providerOf(connectionId)
      const prepared = await connections.prepare(connectionId, profileId)
      const runtime = modules[provider].runtimeFor(prepared)
      return { runtime, folder: prepared.folder, revision: prepared.revision }
    },
    folder: (connectionId: string, profileId: string) =>
      connections.folder(connectionId, profileId),
  }
}

/** Declared registration facts only; listing never constructs or probes a provider. */
export function providerCatalogue(): readonly ProviderDescriptor[] {
  return PROVIDER_DESCRIPTORS
}

/** Only the registration point knows each provider's construction inputs. */
/** The Codex provider's program inputs and its connections' inputs. */
export interface CodexModuleSeams {
  readonly program?: import('./program-policy').ProviderProgramOperations
  readonly runtime: CodexRuntimeSeams
  readonly home: CodexHomeSeams & { readonly provisionHome?: ProvisionHome }
  readonly auth: CodexAuthSeams
}
export type CodexDesktopInputs = CodexDesktopSeams & CodexConnectionDesktopSeams

/** The Claude provider's program inputs and its connections' inputs. */
export interface ClaudeModuleSeams {
  readonly program?: import('./program-policy').ProviderProgramOperations
  readonly runtime: ClaudeProgramSeams & ClaudeRuntimeConnectionSeams
  readonly home: ClaudeHomeSeams & { readonly provisionHome?: ProvisionHome }
  readonly auth: ClaudeAuthSeams
}
export type ClaudeDesktopSeams = ClaudeProgramDesktopSeams & ClaudeConnectionDesktopSeams

export interface ProviderModuleInputs {
  readonly claude: ClaudeModuleSeams
  readonly codex: CodexModuleSeams
}

/** Register native bindings once; providers keep all program/key/renewal decisions. */
export function desktopProviderInputs(
  context: DesktopProviderContext,
  seams: { readonly claude?: ClaudeDesktopSeams; readonly codex?: CodexDesktopInputs } = {},
): ProviderModuleInputs {
  const claude = claudeDesktopInputs(context, seams.claude)
  const connections = claudeConnectionInputs(context, claude.runtime.programFound, seams.claude)
  const codex = codexDesktopInputs(context, seams.codex)
  return {
    claude: {
      ...connections,
      program: claude.program,
      runtime: { ...claude.runtime, ...connections.runtime },
    },
    codex: {
      ...codex,
      ...codexConnectionInputs(context, codex.runtime.command, seams.codex),
    },
  }
}

const claudeFolder =
  (paths: ProviderHomePaths, provision: ProvisionHome | undefined) => (profileId: string) =>
    prepareStateHome(paths, profileId, provision)

/** The Claude provider module, with the operations its connections still answer for it. */
export function bindClaudeModule(paths: ProviderHomePaths, seams: ClaudeModuleSeams) {
  const provider = createClaudeModule(seams)
  const folder = claudeFolder(paths, seams.home.provisionHome)
  const connections: ClaudeConnectionSeams = seams
  return {
    ...provider,
    authPolicy: providerAuthPolicies.claude,
    prepareLaunch: (profileId, connection?) =>
      prepareClaudeLaunch(paths, folder, connections, provider.runtimeFor, profileId, connection),
    home: claudeHomeStrategy(folder, seams.home),
    auth: claudeAuth(paths, seams.auth),
  } satisfies ProviderModule
}

const codexFolder =
  (paths: ProviderHomePaths, provision: ProvisionHome | undefined) => async (profileId: string) => {
    const folder = await prepareStateHome(paths, profileId, provision)
    writeCodexSettings(folder)
    return folder
  }

/** The Codex provider module, with the operations its connections still answer for it. */
export function bindCodexModule(paths: ProviderHomePaths, seams: CodexModuleSeams) {
  const provider = createCodexModule(seams)
  const folder = codexFolder(paths, seams.home.provisionHome)
  const connections: CodexConnectionSeams = seams
  return {
    ...provider,
    authPolicy: providerAuthPolicies.codex,
    prepareLaunch: (profileId, connection?) =>
      prepareCodexLaunch(paths, folder, connections, provider.runtimeFor, profileId, connection),
    home: codexHomeStrategy(paths, folder, seams.home),
    auth: codexAuth(paths, seams.auth),
  } satisfies ProviderModule
}

/**
 * A profile's program folder, made with the provider's own settings and nothing of a connection:
 * no login or key is read and no sign-in is shared into it.
 */
export function providerFolders(
  pathsFor: (provider: Provider) => ProviderHomePaths,
  seams: ProviderModuleInputs,
): Readonly<Record<Provider, (profileId: string) => Promise<string>>> {
  return {
    claude: claudeFolder(pathsFor('claude'), seams.claude.home.provisionHome),
    codex: codexFolder(pathsFor('codex'), seams.codex.home.provisionHome),
  }
}

/** Bind once; no runtime construction, program lookup, home or credential work happens here. */
export function createProviderModules(
  pathsFor: (provider: Provider) => ProviderHomePaths,
  seams: ProviderModuleInputs,
  connectionsFor?: (provider: Provider) => ProviderConnectionOperations,
): ProviderModules {
  const modules: ProviderModules = {
    claude: bindClaudeModule(pathsFor('claude'), seams.claude),
    codex: bindCodexModule(pathsFor('codex'), seams.codex),
  }
  if (!connectionsFor) return modules
  return providerRecord((provider) => ({
    ...modules[provider],
    connections: connectionsFor(provider),
  }))
}

function forwardAuth(auth: Readonly<Record<Provider, HomeAuthOperations>>): ProviderAuthOps {
  return {
    credentialHome: (provider, profileId) => auth[provider].credentialHome(profileId),
    check: (provider, profileId, signal, connection) =>
      connection === undefined
        ? auth[provider].check(profileId, signal)
        : auth[provider].check(profileId, signal, connection),
    probe: (provider, profileId, signal, connection) =>
      connection === undefined
        ? (auth[provider].probe?.(profileId, signal) ?? auth[provider].check(profileId, signal))
        : (auth[provider].probe?.(profileId, signal, connection) ??
          auth[provider].check(profileId, signal, connection)),
    hasNewerCopy: (provider, profileId, connection) =>
      (connection === undefined
        ? auth[provider].hasNewerCopy?.(profileId)
        : auth[provider].hasNewerCopy?.(profileId, connection)) ?? false,
    reprovision: (provider, profileId, newerOnly, stillWanted, connection) =>
      connection !== undefined
        ? auth[provider].reprovision(profileId, newerOnly, stillWanted, connection)
        : newerOnly === undefined
          ? auth[provider].reprovision(profileId)
          : auth[provider].reprovision(profileId, newerOnly, stillWanted),
    signIn: (provider, profileId, signal, connection) =>
      connection === undefined
        ? auth[provider].signIn(profileId, signal)
        : auth[provider].signIn(profileId, signal, connection),
    replaceARefusedCopy: (provider, profileId, refused, stillWanted, connection) =>
      connection === undefined
        ? auth[provider].replaceARefusedCopy(profileId, refused, stillWanted)
        : auth[provider].replaceARefusedCopy(profileId, refused, stillWanted, connection),
  }
}

export function providerAuthFromModules(modules: ProviderModules): ProviderAuthOps {
  return forwardAuth(providerRecord((provider) => modules[provider].auth))
}

/** The program's logins behind their claims, with each provider's own port and refusal. */
export function programLoginOver(ops: ProviderAuthOps): ProgramLogin {
  return claimedProgramLogin(ops, {
    key: (provider, profileId) => providerDefinitions[provider].signInKey(profileId),
    conflict: (provider, holder, profileId) =>
      providerDefinitions[provider].signInConflict(holder, profileId),
  })
}

/** Keep optional program lookups bound without reading them during desktop composition. */
export function providerProgramPathsFromModules(
  modules: ProviderModules,
): Readonly<Record<Provider, (() => string | null) | undefined>> {
  return providerRecord((provider) => {
    const service = modules[provider].program
    return service?.installedPath?.bind(service)
  })
}

/** Use the caches already bound by each provider; legacy runtime-only modules have no versions. */
export function providerVersionsFromModules(
  modules: ProviderModules,
): ReturnType<typeof orderedProgramVersions> {
  return orderedProgramVersions(
    providerRecord((provider) => {
      const service = modules[provider].program
      return service?.version?.bind(service)
    }),
  )
}

import { claudeFacts } from './claude/registration'
import { codexFacts } from './codex/registration'
import type { ProviderAuthPolicy } from '@brobot2/runtime/provider-module'
import type { ProviderFacts, ProviderKnowledge } from './provider-facts'
import type { ProviderDefinition } from './transcript-policy'

/** Each adapter's one object of facts. The tables below are views of it; its bound module reads it. */
const providerFacts: Readonly<Record<Provider, ProviderFacts>> = {
  claude: claudeFacts,
  codex: codexFacts,
}
export const providerDefinitions: Readonly<Record<Provider, ProviderDefinition>> = providerFacts
/** Instruction and memory readers supplied by each registered adapter. */
export const providerKnowledge: Readonly<Record<Provider, ProviderKnowledge>> = providerFacts
/** Legacy recorded keys stay readable independently of the selected provider. */
export const legacyLaunchSettingKeys = [...CLAUDE_LAUNCH_SETTING_KEYS, ...CODEX_LAUNCH_SETTING_KEYS]

/** Native authentication policies supplied by each registered adapter. */
export const providerAuthPolicies: Readonly<Record<Provider, ProviderAuthPolicy>> = {
  claude: claudeFacts.authPolicy,
  codex: codexFacts.authPolicy,
}

export { loginReaders }

import { claudeSetupService, type ClaudeSetupDependencies } from './claude/setup-service'
import type { SetupServices } from '../provider-setup/service'

/** Each provider's setup service, as its adapter binds it. */
export function providerSetupServices(
  deps: Omit<ClaudeSetupDependencies, 'findProgram'>,
): SetupServices {
  return { claude: claudeSetupService(deps) }
}

export {
  legacyAccountRecordFormat,
  providerAccountsFile,
  readKeptAccounts,
  writeKeptAccounts,
  type KnownAccount,
  type KeptAccounts,
} from './claude/account-record'
export { legacySharedSkillProvider } from './codex/skills'
export { recordedNativeRead as historicalInstructionReads } from './codex/given'
export { recordedProfileMemory as historicalProfileMemory } from './claude/given'
export { isAProfilesWork, workspaceInstructionNames } from './workspace-layout.mjs'

export async function startSettingsLocator() {
  const { default: start } = await import('./claude/local-settings-locator.worker?nodeWorker')
  return withWorkerMemory('settings-locator', () => start({}))
}

export type { ProviderAuthOps } from './auth-operations'
export type { AdmittedSignIn, ProgramLogin }
export { weighedSignInCheck }
