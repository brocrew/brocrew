/// <reference types="electron-vite/node" />

import type { AgentRuntime } from '@brobot2/runtime'
import { theAppsHost } from '@brobot2/runtime/host'
import { withWorkerMemory } from '../worker-memory'
import { CLAUDE_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/claude'
import { CODEX_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/codex'

import {
  providerDescriptor,
  providerRecord,
  PROVIDER_DESCRIPTORS,
  type Provider,
  type ProviderConnection,
  type ProviderDescriptor,
  SUPPORTED_PROVIDERS,
  compatibilityConnectionId,
  onAServer,
} from '@brobot2/shared'
import { createClaudeModule, type ClaudeProgramSeams } from './claude'
import {
  kindIdOf,
  claudeAuth,
  claudeConnectionInputs,
  codexAuth,
  codexConnectionInputs,
  codexHomeStrategy,
  codexSignInAsRead,
  prepareCodexLaunch,
  opencodeAuth,
  opencodeConnectionInputs,
  opencodeHomeStrategy,
  prepareOpencodeLaunch,
  type CodexAuthSeams,
  type CodexConnectionDesktopSeams,
  type CodexConnectionSeams,
  type CodexHomeSeams,
  claudeHomeStrategy,
  loginReaders,
  prepareClaudeLaunch,
  reachedByTheProgramLogin,
  runsOnAKeyOver,
  ownStandingOf,
  aServerRuntime,
  type SavedKeys,
  type ServerLink,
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
  type ProviderAuthOps,
  type HomeAuthOperations,
  type ProviderAccess,
  type ProviderAccesses,
  type ProviderConnectionOperations,
} from '../connections'
import { prepareStateHome } from './home'
import { providerDefinitions } from './provider-table'
import { createCodexModule, writeCodexSettings, type CodexRuntimeSeams } from './codex'
import { claudeDesktopInputs, type ClaudeProgramDesktopSeams } from './claude/desktop'
import { codexDesktopInputs, type CodexDesktopSeams } from './codex/desktop'
import { createOpencodeModule, type OpencodeRuntimeSeams } from './opencode'
import { opencodeDesktopInputs, type OpencodeDesktopSeams } from './opencode/desktop'
import type { DesktopProviderContext } from './desktop-context'
import { orderedProgramVersions, programVersionOf } from './program-policy'
import type { ProviderHomePaths, ProviderModule, ProviderModules, ProvisionHome } from './module'

export type { ProviderModules } from './module'
export type { KeyAnswer }

export type HostDoor = {
  readonly connections: Pick<
    ComposedConnections,
    'list' | 'kinds' | 'update' | 'remove' | 'addServer'
  >
  launch(
    connectionId: string,
    profileId: string,
  ): Promise<{
    readonly runtime: AgentRuntime
    readonly folder: string
    readonly revision: number
  }>
  /**
   * `undefined` gives a new conversation's default. `null` (recorded with none) throws
   * ProviderConnectionUnavailable.
   */
  chosen(provider: Provider, recorded?: string | null): ProviderConnection
  /** A removed connection something still records. */
  removed(provider: Provider, connectionId: string): ProviderConnection | undefined
  recorded(): readonly ProviderConnection[]
  kindOf(connection: ProviderConnection): string
  /** Whether this connection uses the program's own login. */
  runsOnTheProgramLogin(provider: Provider, connectionId: string): boolean
  readonly programLogin?: ProgramLogin
  /**
   * Its sign-in connections on this Mac (not servers): the ones a change to the program's own
   * login reaches.
   */
  reachedByTheProgramLogin(provider: Provider): ReadonlySet<string>
  /**
   * Standing for a key or server connection; `null` where the program's own check answers instead.
   */
  ownStanding(connectionId: string): Promise<OwnStanding> | null
  /** What a conversation from before connections were recorded ran on. */
  unrecorded(provider: Provider): Unrecorded
  readonly keys: ConnectionKeys
}

export type DoorOfTheHost = Pick<
  HostDoor,
  | 'chosen'
  | 'removed'
  | 'recorded'
  | 'kindOf'
  | 'runsOnTheProgramLogin'
  | 'programLogin'
  | 'reachedByTheProgramLogin'
  | 'ownStanding'
  | 'unrecorded'
  | 'keys'
> & {
  readonly connections: Pick<
    HostDoor['connections'],
    'list' | 'kinds' | 'update' | 'remove' | 'addServer'
  >
  /** No login is renewed without `owned`; with it, a renewal runs inside the caller's run. */
  launch(
    connectionId: string,
    profileId: string,
    owned?: OwnedRun,
  ): Promise<{
    readonly runtime: AgentRuntime
    readonly folder: string
    readonly revision: number
    readonly loginRenewed?: boolean
    /** For a rejected turn and its reopen; a key has none. */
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

export function doorOverModules(
  access: ProviderAccesses,
  {
    list,
    kinds,
    update,
    remove,
    addServer,
    keys: keyCommands,
  }: DoorOfTheHost['connections'] & { readonly keys: ConnectionKeys },
  removed: (provider: Provider, connectionId: string) => ProviderConnection | undefined,
  revision: (provider: Provider, connectionId: string) => number,
  keys: SavedKeys,
  servers?: ServerLink,
): DoorOfTheHost {
  const reachedServers = new Set<string>()
  const bound = (provider: Provider) => {
    const connections = access[provider].connections
    if (!connections) throw new Error('Provider connection services were not bound')
    return connections
  }
  const recorded = () => Object.values(access).flatMap((one) => one.connections?.list() ?? [])
  const runsOnAKey = runsOnAKeyOver(recorded, removed)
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
      addServer,
    },
    keys: keyCommands,
    ownStanding: (connectionId) =>
      ownStandingOf(
        recorded().find((one) => one.id === connectionId) ??
          SUPPORTED_PROVIDERS.map((provider) => removed(provider, connectionId)).find(Boolean),
        keys,
        keyCommands.refusals,
        {
          link: servers,
          reached: reachedServers,
          programStanding: (provider, version) =>
            providerDefinitions[provider].programStanding?.(version),
        },
      ),
    reachedByTheProgramLogin: (provider) => reachedByTheProgramLogin(bound(provider).list()),
    chosen: (provider, connectionId) => {
      if (connectionId === null) throw new ProviderConnectionUnavailable()
      return bound(provider).resolve(connectionId)
    },
    removed,
    recorded,
    kindOf: kindIdOf,
    runsOnTheProgramLogin: (provider, connectionId) =>
      hasProgramLogin(provider) &&
      runsOnAKey(connectionId) !== true &&
      !onAServer(recorded().find((one) => one.id === connectionId)),
    programLogin: programLoginOver(providerAuthFromModules(access)),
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
      // The agent host runs there: nothing of this Mac's folder or sign-in is prepared for it.
      if (onAServer(record)) {
        if (servers === undefined) throw new Error('This build cannot reach servers.')
        const of = { host: record.sshHost!, connection: record.id, provider: record.provider }
        return { runtime: aServerRuntime(of, servers), folder: '', revision: at }
      }
      const one = access[record.provider]
      let runtime: AgentRuntime | undefined
      const renewal = runsOnAKey(connectionId) ? undefined : one.auth.renewal
      const { home, loginRenewed } = await preparedOnARenewedLogin(
        renewal,
        async () => {
          const prepared = await one.prepareLaunch(profileId, connection)
          runtime = prepared.runtime
          return prepared.home
        },
        owned,
      )
      return { runtime: runtime!, folder: home, revision: at, loginRenewed, renewal }
    },
  }
}

/** Whether any of the provider's connections runs on the program's own sign-in. */
const hasProgramLogin = (provider: Provider): boolean =>
  providerDescriptor(provider).connections.authMethods.includes('sign-in')

/** Declared registration facts only; listing never constructs or probes a provider. */
export function providerCatalogue(): readonly ProviderDescriptor[] {
  return PROVIDER_DESCRIPTORS
}

export interface CodexModuleSeams {
  readonly program?: import('./program-policy').ProviderProgramOperations
  readonly runtime: CodexRuntimeSeams
  readonly home: CodexHomeSeams & { readonly provisionHome?: ProvisionHome }
  readonly auth: CodexAuthSeams
}
export type CodexDesktopInputs = CodexDesktopSeams & CodexConnectionDesktopSeams

export interface ClaudeModuleSeams {
  readonly program?: import('./program-policy').ProviderProgramOperations
  readonly runtime: ClaudeProgramSeams & ClaudeRuntimeConnectionSeams
  readonly home: ClaudeHomeSeams & { readonly provisionHome?: ProvisionHome }
  readonly auth: ClaudeAuthSeams
}
export type ClaudeDesktopSeams = ClaudeProgramDesktopSeams & ClaudeConnectionDesktopSeams

export interface OpencodeModuleSeams {
  readonly program?: import('./program-policy').ProviderProgramOperations
  readonly runtime: OpencodeRuntimeSeams
  readonly home: { readonly provisionHome?: ProvisionHome }
  readonly connection: ReturnType<typeof opencodeConnectionInputs>
}

export interface ProviderModuleInputs {
  readonly claude: ClaudeModuleSeams
  readonly codex: CodexModuleSeams
  readonly opencode: OpencodeModuleSeams
}

export function desktopProviderInputs(
  context: DesktopProviderContext,
  seams: {
    readonly claude?: ClaudeDesktopSeams
    readonly codex?: CodexDesktopInputs
    readonly opencode?: OpencodeDesktopSeams
  } = {},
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
    opencode: {
      ...opencodeDesktopInputs(context, seams.opencode),
      home: {},
      connection: opencodeConnectionInputs(context.keys),
    },
  }
}

const claudeFolder =
  (paths: ProviderHomePaths, provision: ProvisionHome | undefined) => (profileId: string) =>
    prepareStateHome(paths, profileId, provision)

export function bindClaudeModule(
  paths: ProviderHomePaths,
  seams: ClaudeModuleSeams,
  host?: ReturnType<typeof theAppsHost>,
) {
  const provider = createClaudeModule(seams, host)
  const folder = claudeFolder(paths, seams.home.provisionHome)
  const connections: ClaudeConnectionSeams = seams
  return {
    module: { ...provider, authPolicy: providerAuthPolicies.claude } satisfies ProviderModule,
    access: {
      prepareLaunch: (profileId, connection) =>
        prepareClaudeLaunch(paths, folder, connections, provider.runtimeFor, profileId, connection),
      home: claudeHomeStrategy(folder, seams.home),
      auth: claudeAuth(paths, seams.auth),
    } satisfies ProviderAccess,
  }
}

const codexFolder =
  (paths: ProviderHomePaths, provision: ProvisionHome | undefined) => async (profileId: string) => {
    const folder = await prepareStateHome(paths, profileId, provision)
    writeCodexSettings(folder)
    return folder
  }

const codexRuntimeOnThisMachine = (seams: CodexModuleSeams) => ({
  ...seams.runtime,
  signIn: codexSignInAsRead,
})

export function bindCodexModule(
  paths: ProviderHomePaths,
  seams: CodexModuleSeams,
  host = theAppsHost({ codex: codexRuntimeOnThisMachine(seams) }),
) {
  const provider = createCodexModule(seams, host)
  const folder = codexFolder(paths, seams.home.provisionHome)
  const connections: CodexConnectionSeams = seams
  return {
    module: { ...provider, authPolicy: providerAuthPolicies.codex } satisfies ProviderModule,
    access: {
      prepareLaunch: (profileId, connection) =>
        prepareCodexLaunch(paths, folder, connections, provider.runtimeFor, profileId, connection),
      home: codexHomeStrategy(paths, folder, seams.home),
      auth: codexAuth(paths, seams.auth),
    } satisfies ProviderAccess,
  }
}

export function bindOpencodeModule(paths: ProviderHomePaths, seams: OpencodeModuleSeams) {
  const provider = createOpencodeModule(seams)
  const folder = (profileId: string) =>
    prepareStateHome(paths, profileId, seams.home.provisionHome)
  return {
    module: { ...provider, authPolicy: providerAuthPolicies.opencode } satisfies ProviderModule,
    access: {
      prepareLaunch: (profileId, connection) =>
        prepareOpencodeLaunch(
          folder,
          seams.connection,
          provider.runtimeFor,
          profileId,
          connection,
        ),
      home: opencodeHomeStrategy(folder),
      auth: opencodeAuth(paths),
    } satisfies ProviderAccess,
  }
}

export function createProviderModules(
  pathsFor: (provider: Provider) => ProviderHomePaths,
  seams: ProviderModuleInputs,
  connectionsFor?: (provider: Provider) => ProviderConnectionOperations,
): { readonly modules: ProviderModules; readonly access: ProviderAccesses } {
  const host = theAppsHost({
    claude: seams.claude.runtime,
    codex: codexRuntimeOnThisMachine(seams.codex),
  })
  const claude = bindClaudeModule(pathsFor('claude'), seams.claude, host)
  const codex = bindCodexModule(pathsFor('codex'), seams.codex, host)
  const opencode = bindOpencodeModule(pathsFor('opencode'), seams.opencode)
  const modules: ProviderModules = { claude: claude.module, codex: codex.module, opencode: opencode.module }
  const access: ProviderAccesses = { claude: claude.access, codex: codex.access, opencode: opencode.access }
  if (!connectionsFor) return { modules, access }
  return {
    modules,
    access: providerRecord((provider) => ({
      ...access[provider],
      connections: connectionsFor(provider),
    })),
  }
}

function forwardAuth(auth: Readonly<Record<Provider, HomeAuthOperations>>): ProviderAuthOps {
  return {
    credentialHome: (provider, profileId) => auth[provider].credentialHome(profileId),
    check: (provider, profileId, signal, connection) =>
      auth[provider].check(profileId, signal, connection),
    probe: (provider, profileId, signal, connection) =>
      auth[provider].probe?.(profileId, signal, connection) ??
      auth[provider].check(profileId, signal, connection),
    reprovision: (provider, profileId, stillWanted, connection) =>
      auth[provider].reprovision(profileId, stillWanted, connection),
    signIn: (provider, profileId, signal, connection) =>
      auth[provider].signIn(profileId, signal, connection),
  }
}

export function providerAuthFromModules(access: ProviderAccesses): ProviderAuthOps {
  return forwardAuth(providerRecord((provider) => access[provider].auth))
}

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

function boundVersionReaders(modules: ProviderModules) {
  return providerRecord((provider) => {
    const service = modules[provider].program
    return service?.version?.bind(service)
  })
}

export function providerVersionsFromModules(
  modules: ProviderModules,
): ReturnType<typeof orderedProgramVersions> {
  return orderedProgramVersions(boundVersionReaders(modules))
}

/** One connection's own provider version, through the same bound reader and no other provider's. */
export function providerVersionFromModules(
  modules: ProviderModules,
): ReturnType<typeof programVersionOf> {
  return programVersionOf(boundVersionReaders(modules))
}

import { claudeFacts } from './claude/registration'
import { codexFacts } from './codex/registration'
import { opencodeFacts } from './opencode/registration'
import type { ProviderAuthPolicy } from '@brobot2/runtime/provider-module'
export { providerDefinitions, providerKnowledge } from './provider-table'
/** Legacy recorded keys stay readable independently of the selected provider. */
export const legacyLaunchSettingKeys = [...CLAUDE_LAUNCH_SETTING_KEYS, ...CODEX_LAUNCH_SETTING_KEYS]

export const providerAuthPolicies: Readonly<Record<Provider, ProviderAuthPolicy>> = {
  claude: claudeFacts.authPolicy,
  codex: codexFacts.authPolicy,
  opencode: opencodeFacts.authPolicy,
}

export { loginReaders, ProviderConnectionUnavailable }

import { claudeSetupService, type ClaudeSetupDependencies } from './claude/setup-service'
import type { SetupServices } from '../provider-setup/service'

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

export type { ProviderAuthOps }
export type { AdmittedSignIn, ProgramLogin }
export { weighedSignInCheck }
