import type { AgentRuntime, ProviderRuntimeContext } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import type { MemoryLoadedEvent } from '../shared/conversation-events'
import type { SessionInstructions } from '../shared/instruction-contracts'
import type { ProviderConfigInfo } from '../shared/runtime-ipc'
import type { TextPackUse } from '../shared/text-pack'
import type { DoorOfTheHost } from './providers'
import type { InstructionContext } from './runtime/factory-text'
import { memoryNoteDir, noteNamesIn } from './runtime/memory-notes'
import { folderIsGone } from './runtime/scratch-cwd'
import type { LaunchProfileFile } from './runtime/what-this-agent-was-given'
import type { SavedMethodsReading } from './saved-methods'
import type { PreparedBuiltInSkills } from './skills/prepare-built-in-skills'
import type { TextPackRead } from './skills/text-pack'

/**
 * Starting an agent, behind the door: everything read or written in the agent's folders for a start
 * or a reopen happens here, where its program runs. The app core asks once and takes what it records
 * from the answer.
 */

/** What reading an agent's instruction files answers. */
interface LaunchInstructionsRead {
  instructions: SessionInstructions
  systemHint: string | undefined
  /** The one row a launch is worth, or `null`. Absent: nothing to say. */
  memoryLoaded?: MemoryLoadedEvent | null
  /** What this life's first turn carries in front of its words. Absent: nothing is owed. */
  firstTurnLead?: string
  /**
   * BroCrew's profile file for this launch: its text, its sections, where it was published and
   * whether it was refused.
   */
  profileFile?: LaunchProfileFile | null
  /** The text pack a build run from its source read for this launch, or could not use. */
  textPack?: TextPackUse
  context?: InstructionContext
}

/** The folder work of one machine. */
export interface AgentFolderOps {
  /** The directory the session runs in; its profile's own home when the caller asked for none. */
  resolveCwd(profileId: string, requested: string | undefined): string
  sharedSkillsRoot?: () => Promise<string>
  prepareSharedSkills?: () => Promise<void>
  beforeSkillDiscovery?: () => Promise<void>
  prepareBuiltInSkills?: (input: {
    provider: Provider
    providerHome: string
    isCurrent: () => boolean
    inUseUntil?: Promise<void>
    /** The launch's one reading of a text pack. */
    pack?: TextPackRead
  }) => Promise<PreparedBuiltInSkills>
  /**
   * The instruction files this launch appends, read now: the profile's own memory, the cwd chain and
   * the app's own workspace file. Called on a start and on a reopen, which re-reads. Absent: nothing
   * is appended.
   */
  readInstructions?: (
    provider: Provider,
    cwd: string,
    providerHome: string,
    /** What the app knows of this conversation. */
    context: InstructionContext,
    /** The launch's one reading of a text pack; absent for a composition made only to be read. */
    pack: TextPackRead | undefined,
    /**
     * A launch publishes the profile's bundle into its provider home; a look composes the same
     * reading and writes nothing there.
     */
    use: 'a-launch' | 'a-look',
  ) => LaunchInstructionsRead
  /** What is really in a provider home. */
  readProviderConfig(provider: Provider, providerHome: string): ProviderConfigInfo
  readSavedMethodsFor?(profile: string, at: number): SavedMethodsReading
}

export interface AgentToLaunch {
  readonly provider: Provider
  readonly connectionId: string
  /** Whose home the program runs in. */
  readonly profileId: string
  /** The folder it runs in, already asked about with {@link AgentDoor.workingFolder}. */
  readonly folder: string
  /** What the app knows of the conversation, for the instructions that go into the folder. */
  readonly context: () => InstructionContext
  readonly pack: TextPackRead | undefined
  /** Whether the launch is still wanted, and when its program is confirmed gone. */
  readonly isCurrent: () => boolean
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
  readonly builtInSkills: PreparedBuiltInSkills | undefined
  /** What the program's start or resume is told about the folder. */
  readonly folderOptions: Pick<
    ProviderRuntimeContext,
    'builtInSkills' | 'sharedSkillsRoot' | 'beforeSkillDiscovery'
  > & { readonly providerHome: string }
  /** Read once the program has started, which writes some of these files itself. */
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
  /**
   * The folder a conversation runs in, which a start asks about first: a folder named that is not
   * there is refused, and none named is the profile's own home.
   */
  workingFolder(profileId: string, asked: string | undefined): string
}

async function skillsFor(
  folders: AgentFolderOps,
  agent: AgentToLaunch,
  providerHome: string,
): Promise<PreparedBuiltInSkills | undefined> {
  if (!folders.prepareBuiltInSkills) return undefined
  const sharedRoot = await folders.sharedSkillsRoot?.()
  if (sharedRoot) await folders.prepareSharedSkills?.()
  const { provider, isCurrent, inUseUntil, pack } = agent
  const installed = await folders.prepareBuiltInSkills({
    provider,
    providerHome,
    isCurrent,
    inUseUntil,
    ...(pack ? { pack } : {}),
  })
  if (!isCurrent())
    throw new Error('The skill launch was cancelled or its profile is no longer available.')
  return sharedRoot ? { ...installed, sharedRoot } : installed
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
export function withAgentLaunch(door: DoorOfTheHost, folders: AgentFolderOps): AgentDoor {
  return {
    ...door,
    workingFolder: (profileId, asked) => folders.resolveCwd(profileId, asked),
    async launchAgent(agent) {
      const { provider, profileId, folder: cwd } = agent
      const launched = await door.launch(agent.connectionId, profileId, agent.owned)
      const providerHome = launched.folder
      const builtInSkills = await skillsFor(folders, agent, providerHome)
      let instructions: LaunchedAgent['instructions']
      if (folders.readInstructions) {
        const context = agent.context()
        const read = folders.readInstructions(
          provider,
          cwd,
          providerHome,
          context,
          agent.pack,
          'a-launch',
        )
        instructions = { ...read, context: read.context ?? context }
      }
      return {
        runtime: launched.runtime,
        providerHome,
        cwd,
        loginRenewed: launched.loginRenewed === true,
        renewal: launched.renewal,
        instructions,
        builtInSkills,
        folderOptions: { providerHome, ...skillOptions(builtInSkills, folders) },
        afterStart: () => {
          const dir = memoryNoteDir(provider, providerHome)
          return {
            config: folders.readProviderConfig(provider, providerHome),
            memoryNotes: { dir, names: noteNamesIn(dir) ?? new Set<string>() },
          }
        },
        readSavedMethods: (profile, at) => folders.readSavedMethodsFor?.(profile, at),
        folderIsGone,
      }
    },
  }
}
