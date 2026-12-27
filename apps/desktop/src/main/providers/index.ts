/// <reference types="electron-vite/node" />

import type { AgentRuntime } from '@brobot2/runtime'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { theAppsHost } from '@brobot2/runtime/host'
import { withWorkerMemory } from '../worker-memory'
import { CLAUDE_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/claude'
import { CODEX_LAUNCH_SETTING_KEYS } from '@brobot2/runtime/codex'

import {
  hasProgramSignIn,
  providerRecord,
  PROVIDER_DESCRIPTORS,
  type Provider,
  type ProviderConnection,
  type ProviderDescriptor,
  type ServerTarget,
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
  codexConnectionLaunch,
  opencodeAuth,
  opencodeConnectionInputs,
  opencodeHomeStrategy,
  opencodeConnectionLaunch,
  type CodexAuthSeams,
  type CodexConnectionDesktopSeams,
  type CodexConnectionSeams,
  type CodexHomeSeams,
  claudeHomeStrategy,
  loginReaders,
  claudeConnectionLaunch,
  reachedByTheProgramLogin,
  runsOnAKeyOver,
  ownStandingOf,
  aServerRuntime,
  type SavedKeys,
  type ServerLink,
  type ServerLook,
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
import type { ServerNotMoved } from '../../shared/provider-connection-edit'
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
    'list' | 'kinds' | 'add' | 'update' | 'remove' | 'addServer'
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
  /** What a server's last finished check answered; `undefined` before its first has. */
  lastServerStanding(connectionId: string): OwnStanding | undefined
  /** Whether a server could not be reached just now, as far as is known without asking it. */
  serverNotReached?(host: string): boolean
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
  | 'lastServerStanding'
  | 'serverNotReached'
  | 'unrecorded'
  | 'keys'
> & {
  readonly connections: Pick<
    HostDoor['connections'],
    'list' | 'kinds' | 'add' | 'remove' | 'addServer'
  > & {
    /** A server's new address is asked first for what its agents keep there. */
    update(
      id: string,
      change: Parameters<HostDoor['connections']['update']>[1] & {
        readonly anyway?: true
        /** Whether an agent is in a turn on it. */
        readonly agentsWorking?: () => boolean
      },
    ): Promise<Awaited<ReturnType<HostDoor['connections']['update']>> | ServerNotMoved>
  }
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
    add,
    update,
    remove,
    addServer,
    isRecorded,
    keys: keyCommands,
  }: DoorOfTheHost['connections'] &
    Pick<ComposedConnections, 'isRecorded'> & { readonly keys: ConnectionKeys },
  removed: (provider: Provider, connectionId: string) => ProviderConnection | undefined,
  revision: (provider: Provider, connectionId: string) => number,
  keys: SavedKeys,
  servers?: ServerLink,
): DoorOfTheHost {
  const reachedServers = new Set<string>()
  // One check of a server at a time: a second ask joins the one running. Removing the connection
  // stops it, so nothing the check would install or start on the server follows the removal.
  const serverChecks = new Map<
    string,
    { readonly standing: Promise<OwnStanding>; readonly stop: AbortController }
  >()
  const serverAnswers = new Map<string, OwnStanding>()
  // Removals still at work on their servers: one added again meanwhile is set up after its removal.
  // The removal itself does not wait for them, so the row goes at once.
  const removing = new Map<string, Promise<void>>()
  const place = ({ connection, host }: Pick<ServerTarget, 'connection' | 'host'>) =>
    JSON.stringify([connection, host])
  const serverOf = (id: string): ServerTarget | undefined => {
    const row = recorded().find((one) => one.id === id && one.sshHost != null)
    return row && { host: row.sshHost!, connection: id, provider: row.provider }
  }
  /** What it last answered no longer holds: it is set up again, or somewhere else. */
  const forgetServer = (id: string) => {
    serverAnswers.delete(id)
    reachedServers.delete(id)
  }
  /** Stops what the connection runs on a server it has left; only a later check there waits for it. */
  const leaveServer = (of: ServerTarget): void => {
    if (servers?.remove === undefined) return
    removing.set(
      place(of),
      (removing.get(place(of)) ?? Promise.resolve())
        .then(() => servers.remove!(of))
        .catch((error: unknown) =>
          console.warn(
            `connection ${of.connection} has left ${of.host}, but its service there may still run: ${errorMessage(error)}`,
          ),
        ),
    )
  }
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
      add,
      update: async (id, change) => {
        const { anyway, agentsWorking, ...changed } = change
        const before = serverOf(id)
        const host = changed.fields?.host?.trim()
        if (before === undefined || !host || host === before.host) return update(id, changed)
        const old = servers?.look?.(before).catch(() => undefined)
        let there: ServerLook | undefined
        try {
          there = await servers?.look?.({ ...before, host })
        } catch (error) {
          return { notMoved: 'not-reached', reason: errorMessage(error) }
        }
        const here = await old
        const isAnother = here?.server !== there?.server
        if (isAnother && isRecorded(id)) {
          // No turn is cut off, but nobody waits for a server that no longer answers.
          if (here !== undefined && agentsWorking?.()) return { notMoved: 'agents-working' }
          if (!there?.worked && !anyway) return { notMoved: 'nothing-there' }
        }
        const view = await update(id, changed)
        serverChecks.get(id)?.stop.abort()
        forgetServer(id)
        if (isAnother && here !== undefined) leaveServer(before)
        return view
      },
      remove: async (id, provider) => {
        const left = serverOf(id)
        await remove(id, provider)
        if (left === undefined) return
        // Only now is no further check of it begun, so none is left that could set it up again.
        serverChecks.get(id)?.stop.abort(new Error('This connection was removed.'))
        forgetServer(id)
        leaveServer(left)
      },
      addServer,
    },
    keys: keyCommands,
    ownStanding: (connectionId) => {
      const running = serverChecks.get(connectionId)
      if (running !== undefined) return running.standing
      const current = recorded().find((one) => one.id === connectionId)
      const connection =
        current ??
        SUPPORTED_PROVIDERS.map((provider) => removed(provider, connectionId)).find(Boolean)
      // A check sets the server up, so a removed one is not asked.
      if (current === undefined && connection?.sshHost != null)
        return Promise.resolve({
          offered: false,
          auth: {
            state: 'unknown',
            reason: 'This connection was removed.',
            server: 'cannot-connect',
          },
        })
      const stop = new AbortController()
      const standing = ownStandingOf(connection, keys, keyCommands.refusals, {
        link: servers && {
          ...servers,
          check: async (of, signal) => {
            await removing.get(place(of))
            return servers.check(of, signal)
          },
        },
        reached: reachedServers,
        programStanding: (provider, version) =>
          providerDefinitions[provider].programStanding?.(version),
        signal: stop.signal,
      })
      if (standing === null || connection?.sshHost == null) return standing
      serverChecks.set(connectionId, { standing, stop })
      // Settled in the check's own first step, so a caller that awaited it next asks afresh.
      const settled = () => serverChecks.delete(connectionId)
      void standing.then((said) => {
        // One that was ended says nothing of the server.
        if (!stop.signal.aborted) serverAnswers.set(connectionId, said)
        settled()
      }, settled)
      return standing
    },
    lastServerStanding: (connectionId) => serverAnswers.get(connectionId),
    serverNotReached: (host) => servers?.notReached?.(host) ?? false,
    reachedByTheProgramLogin: (provider) => reachedByTheProgramLogin(bound(provider).list()),
    chosen: (provider, connectionId) => {
      if (connectionId === null) throw new ProviderConnectionUnavailable()
      return bound(provider).resolve(connectionId)
    },
    removed,
    recorded,
    kindOf: kindIdOf,
    runsOnTheProgramLogin: (provider, connectionId) =>
      hasProgramSignIn(provider) &&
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

interface OpencodeModuleSeams {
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
      prepareLaunch: claudeConnectionLaunch(paths, folder, connections, provider.runtimeFor),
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
      prepareLaunch: codexConnectionLaunch(paths, folder, connections, provider.runtimeFor),
      home: codexHomeStrategy(paths, folder, seams.home),
      auth: codexAuth(paths, seams.auth),
    } satisfies ProviderAccess,
  }
}

function bindOpencodeModule(
  paths: ProviderHomePaths,
  seams: OpencodeModuleSeams,
  host?: ReturnType<typeof theAppsHost>,
) {
  const provider = createOpencodeModule(seams, host)
  const folder = (profileId: string) => prepareStateHome(paths, profileId, seams.home.provisionHome)
  return {
    module: { ...provider, authPolicy: providerAuthPolicies.opencode } satisfies ProviderModule,
    access: {
      prepareLaunch: opencodeConnectionLaunch(paths, folder, seams.connection, provider.runtimeFor),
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
    opencode: seams.opencode.runtime,
  })
  const claude = bindClaudeModule(pathsFor('claude'), seams.claude, host)
  const codex = bindCodexModule(pathsFor('codex'), seams.codex, host)
  const opencode = bindOpencodeModule(pathsFor('opencode'), seams.opencode, host)
  const modules: ProviderModules = {
    claude: claude.module,
    codex: codex.module,
    opencode: opencode.module,
  }
  const access: ProviderAccesses = {
    claude: claude.access,
    codex: codex.access,
    opencode: opencode.access,
  }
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
    whoseLogin: (provider, signal, connection) => auth[provider].whoseLogin?.(signal, connection),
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
