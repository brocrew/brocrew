import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AgentRuntime, ProviderRuntimeContext } from '@brobot2/runtime'
import type { RemoteRuntime } from '@brobot2/runtime/remote'
import {
  onAServer,
  type Provider,
  type ProviderConnection,
  type ServerTarget,
} from '@brobot2/shared'
import type { ProviderConfigInfo } from '../shared/runtime-ipc'
import type { DoorOfTheHost } from './providers'
import type { InstructionContext } from './runtime/factory-text'
import {
  contextForAnotherMachine,
  type AfterStartRead,
  FolderNotThere,
  prepareBeforeStart,
  readAfterStart,
  skillsAsSent,
  type AgentFolderOps,
  type LaunchInstructionsRead,
  type WirePrepareAnswer,
  type WirePrepareRequest,
} from './prepare-agent'
import type { HandedOnTheServer } from './remote-server/files'
import { folderIsGone } from './runtime/scratch-cwd'
import type { SavedMethodsReading } from './saved-methods'
import type { PreparedBuiltInSkills } from './skills/prepare-built-in-skills'
import type { TextPackRead } from './skills/text-pack'

export type { AgentFolderOps } from './prepare-agent'

/** What a server does for a start: it prepares the agent's folders there and says what is ready. */
export interface ServerPreparer {
  prepare(
    of: ServerTarget,
    request: WirePrepareRequest,
    signal?: AbortSignal,
  ): Promise<WirePrepareAnswer>
  /**
   * The agent's program there. It calls `onStarted` with what that machine read in the agent's
   * folders once the program has started or resumed.
   */
  runtime(of: ServerTarget, onStarted: (facts: unknown) => void): RemoteRuntime
  /** What a conversation there does with the files attached to its turns. */
  files(of: ServerTarget): HandedOnTheServer
}

/**
 * Starting an agent, behind the door: everything read or written in the agent's folders for a start
 * or a reopen happens here, where its program runs. The app core asks once and takes what it records
 * from the answer.
 */

export interface AgentToLaunch {
  readonly provider: Provider
  readonly connectionId: string
  /** Whose home the program runs in. */
  readonly profileId: string
  /** What names the conversation, in its own part of the temp folder. */
  readonly address: string
  /** The folder it runs in, already asked about with {@link AgentDoor.workingFolder}. */
  readonly folder: string
  /** What the app knows of the conversation, for the instructions that go into the folder. */
  readonly context: () => InstructionContext
  readonly pack: TextPackRead | undefined
  /** Whether the launch is still wanted, and when its program is confirmed gone. */
  readonly isCurrent: () => boolean
  /** Aborted once the launch is not wanted any more: whatever a server still owes it is let go of. */
  readonly signal?: AbortSignal
  readonly inUseUntil: Promise<void>
  /** Runs a login renewal inside a launch the caller owns, so a quit reaches it. */
  readonly owned: Parameters<DoorOfTheHost['launch']>[2]
}

export interface LaunchedAgent {
  readonly runtime: AgentRuntime
  readonly providerHome: string
  readonly cwd: string
  readonly loginRenewed: boolean
  readonly renewal: Awaited<ReturnType<DoorOfTheHost['launch']>>['renewal']
  readonly instructions: (LaunchInstructionsRead & { context: InstructionContext }) | undefined
  /** Present when the program runs on a server: it copies the files attached to a turn there. */
  readonly handedOnTheServer?: HandedOnTheServer
  readonly builtInSkills: PreparedBuiltInSkills | undefined
  /** What the program's start or resume is told about the folder. */
  readonly folderOptions: Pick<
    ProviderRuntimeContext,
    | 'builtInSkills'
    | 'sharedSkillsRoot'
    | 'beforeSkillDiscovery'
    | 'tempFolder'
    | 'scratchFolder'
    | 'agentFolder'
  > & { readonly providerHome: string }
  /**
   * Read once the program has started, which writes some of these files itself. On a server it is
   * what that machine read after the start, once its program has said so.
   */
  afterStart(): {
    readonly config: ProviderConfigInfo
    readonly memoryNotes: { readonly dir: string | null; readonly names: ReadonlySet<string> }
  }
  readSavedMethods(profile: string, at: number): SavedMethodsReading | undefined
  /** Whether a folder a program could not be started in is no longer there. */
  folderIsGone(cwd: string): boolean
}

/** The door the host takes: connections, and starting an agent on one. */
export type AgentDoor = DoorOfTheHost & {
  launchAgent(agent: AgentToLaunch): Promise<LaunchedAgent>
  serverFor?(
    provider: Provider,
    connectionId: string,
  ):
    { connection: ProviderConnection; runtime: RemoteRuntime; files: HandedOnTheServer } | undefined
  /**
   * The folder a conversation runs in, which a start asks about first: a folder named that is not
   * there is refused, and none named is one of the conversation's own, by its `address`. On a server
   * the text typed is the folder there, and none typed is the profile's home there: nothing of this
   * Mac's disk is asked.
   */
  workingFolder(
    profileId: string,
    asked: string | undefined,
    connectionId?: string,
    address?: string,
  ): string
  /** A conversation there never started or was deleted: its folder goes when nothing is in it. */
  leaveFolder?(profileId: string, folder: string): void
}

function skillOptions(
  prepared: PreparedBuiltInSkills | undefined,
  folders: AgentFolderOps,
): Omit<LaunchedAgent['folderOptions'], 'providerHome'> {
  if (!prepared) return {}
  return {
    builtInSkills: prepared.context,
    ...(prepared.sharedRoot
      ? {
          sharedSkillsRoot: prepared.sharedRoot,
          beforeSkillDiscovery: folders.beforeSkillDiscovery,
        }
      : {}),
  }
}

/** The door over this machine's folders. */
export function withAgentLaunch(
  door: DoorOfTheHost,
  folders: AgentFolderOps,
  servers?: ServerPreparer,
): AgentDoor {
  return {
    ...door,
    serverFor(provider, connectionId) {
      const connection = door
        .recorded()
        .find(
          (record) => record.id === connectionId && record.provider === provider && record.enabled,
        )
      if (!servers || !connection || !onAServer(connection)) return undefined
      const target = { host: connection.sshHost!, connection: connection.id, provider }
      return {
        connection,
        runtime: servers.runtime(target, () => {}),
        files: servers.files(target),
      }
    },
    workingFolder: (profileId, asked, connectionId, address) =>
      onAServer(door.recorded().find((one) => one.id === connectionId))
        ? (asked ?? '').trim()
        : folders.resolveCwd(profileId, asked, address),
    leaveFolder: (profileId, folder) => folders.dropUnusedFolder?.(profileId, folder),
    async launchAgent(agent) {
      const { provider, profileId, folder: cwd } = agent
      const record = door.recorded().find((one) => one.id === agent.connectionId)
      if (record !== undefined && onAServer(record)) {
        // Its program runs there, and so does everything prepared for it: nothing of this Mac's
        // folders, skills or sign-in is read, and what comes back is what the server says.
        if (servers === undefined) throw new Error('This build cannot reach servers.')
        await door.launch(agent.connectionId, profileId, agent.owned)
        const target = { host: record.sshHost!, connection: record.id, provider }
        const answer = await servers.prepare(
          target,
          {
            provider,
            profileId,
            cwd,
            context: contextForAnotherMachine(agent.context()),
            ...(folders.skillsToSend
              ? { skills: skillsAsSent(folders.skillsToSend(agent.pack)) }
              : {}),
          },
          agent.signal,
        )
        if ('refused' in answer)
          throw new (answer.folderNotThere ? FolderNotThere : Error)(answer.refused)
        const builtInSkills = answer.builtInSkills && {
          ...answer.builtInSkills,
          isCurrent: agent.isCurrent,
        }
        // The program says what it read, in its answer to the start; nothing asks before that.
        let read!: AfterStartRead
        let savedMethods: SavedMethodsReading | undefined
        return {
          runtime: servers.runtime(target, (facts) => {
            read = facts as AfterStartRead
            savedMethods = (facts as { savedMethods?: SavedMethodsReading }).savedMethods
          }),
          providerHome: answer.providerHome,
          cwd: answer.cwd,
          handedOnTheServer: servers.files(target),
          loginRenewed: false,
          renewal: undefined,
          instructions: answer.instructions,
          builtInSkills,
          folderOptions: {
            providerHome: answer.providerHome,
            ...skillOptions(builtInSkills, folders),
          },
          afterStart: () => ({
            config: read.config,
            memoryNotes: { dir: read.memoryNotes.dir, names: new Set(read.memoryNotes.names) },
          }),
          readSavedMethods: () => savedMethods,
          folderIsGone: () => false,
        }
      }
      const launched = await door.launch(agent.connectionId, profileId, agent.owned)
      const providerHome = launched.folder
      const tempFolder = folders.tempFolder?.()
      const agentFolder = folders.agentFolder?.(profileId, cwd)
      // It may be in the Trash, or an empty one went with another conversation that used it.
      const madeAgain =
        agentFolder !== undefined && mkdirSync(cwd, { recursive: true }) !== undefined
      const context = {
        ...agent.context(),
        ...(madeAgain ? { folderMadeAgain: true as const } : {}),
      }
      const { instructions, builtInSkills } = await prepareBeforeStart(
        folders,
        { provider, profileId, cwd, providerHome, context },
        { pack: agent.pack, isCurrent: agent.isCurrent, inUseUntil: agent.inUseUntil },
      )
      return {
        runtime: launched.runtime,
        providerHome,
        cwd,
        loginRenewed: launched.loginRenewed === true,
        renewal: launched.renewal,
        instructions,
        builtInSkills,
        folderOptions: {
          providerHome,
          ...skillOptions(builtInSkills, folders),
          ...(tempFolder === undefined
            ? {}
            : { tempFolder, scratchFolder: join(tempFolder, agent.address) }),
          ...(agentFolder === undefined ? {} : { agentFolder }),
        },
        afterStart: () => {
          const { config, memoryNotes } = readAfterStart(folders, provider, providerHome)
          return {
            config,
            memoryNotes: { dir: memoryNotes.dir, names: new Set(memoryNotes.names) },
          }
        },
        readSavedMethods: (profile, at) => folders.readSavedMethodsFor?.(profile, at),
        folderIsGone,
      }
    },
  }
}
