import type { Provider } from '@brobot2/shared'
import type { MemoryLoadedEvent } from '../shared/conversation-events'
import type { SessionInstructions } from '../shared/instruction-contracts'
import type { ProviderConfigInfo } from '../shared/runtime-ipc'
import type { TextPackUse } from '../shared/text-pack'
import { memoryNoteDir, noteNamesIn } from './runtime/memory-notes'
import type { InstructionContext } from './runtime/factory-text'
import type { LaunchProfileFile } from './runtime/what-this-agent-was-given'
import type { SavedMethodsReading } from './saved-methods'
import type { PreparedBuiltInSkills } from './skills/prepare-built-in-skills'
import type { VerifiedBuiltInSkills } from './skills/built-in-catalogue'
import type { TextPackRead } from './skills/text-pack'

/**
 * Preparing an agent's folders: its skills, its instruction files, and what is read once its
 * program has started. One implementation for every machine an agent runs on, over that machine's
 * own folder operations. It brings in nothing of this app's windows or connections, so a server
 * program can run it too.
 */

/** What reading an agent's instruction files answers. */
export interface LaunchInstructionsRead {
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
    /** The skills to place, when they were sent and not read here. */
    skills?: VerifiedBuiltInSkills
  }) => Promise<PreparedBuiltInSkills>
  /** The built-in skills a machine sends to another that is to place them. */
  skillsToSend?(pack: TextPackRead | undefined): VerifiedBuiltInSkills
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

/** What a start asks to have prepared: plain facts, and no path of another machine. */
interface PrepareRequest {
  readonly provider: Provider
  readonly profileId: string
  /** The folder the agent runs in, on the machine that prepares it. */
  readonly cwd: string
  /** The provider's own folder there. */
  readonly providerHome: string
  /** What the app knows of this conversation, for the instruction files. */
  readonly context: InstructionContext
}

/** Only this machine's own launch has these: a quit's cancel, and a text pack read from source. */
interface PrepareLocal {
  readonly pack: TextPackRead | undefined
  readonly skills?: VerifiedBuiltInSkills
  readonly isCurrent: () => boolean
  readonly inUseUntil: Promise<void>
}

/** What is ready before the agent's program starts. */
export interface PreparedBeforeStart {
  readonly instructions: (LaunchInstructionsRead & { context: InstructionContext }) | undefined
  readonly builtInSkills: PreparedBuiltInSkills | undefined
}

/** Places the skills and reads the instruction files, writing the profile's file into the folder. */
export async function prepareBeforeStart(
  folders: AgentFolderOps,
  request: PrepareRequest,
  local: PrepareLocal,
): Promise<PreparedBeforeStart> {
  const { provider, cwd, providerHome } = request
  let builtInSkills: PreparedBuiltInSkills | undefined
  if (folders.prepareBuiltInSkills) {
    const sharedRoot = await folders.sharedSkillsRoot?.()
    if (sharedRoot) await folders.prepareSharedSkills?.()
    const { pack, skills, isCurrent, inUseUntil } = local
    const installed = await folders.prepareBuiltInSkills({
      provider,
      providerHome,
      isCurrent,
      inUseUntil,
      ...(pack ? { pack } : {}),
      ...(skills ? { skills } : {}),
    })
    if (!isCurrent())
      throw new Error('The skill launch was cancelled or its profile is no longer available.')
    builtInSkills = sharedRoot ? { ...installed, sharedRoot } : installed
  }
  let instructions: PreparedBeforeStart['instructions']
  if (folders.readInstructions) {
    const read = folders.readInstructions(
      provider,
      cwd,
      providerHome,
      request.context,
      local.pack,
      'a-launch',
    )
    instructions = { ...read, context: read.context ?? request.context }
  }
  return { instructions, builtInSkills }
}

/** What is read once the program has started, as plain facts. */
export interface AfterStartRead {
  readonly config: ProviderConfigInfo
  readonly memoryNotes: { readonly dir: string | null; readonly names: readonly string[] }
}

/** Whether something a server answered after a start is a reading of its folders. */
export function isAfterStartRead(value: unknown): value is AfterStartRead {
  if (typeof value !== 'object' || value === null) return false
  const { config, memoryNotes } = value as Partial<AfterStartRead>
  return (
    typeof config === 'object' &&
    config !== null &&
    typeof memoryNotes === 'object' &&
    memoryNotes !== null &&
    Array.isArray(memoryNotes.names)
  )
}

/** What is read once the program has started, since it writes some of these files itself. */
export function readAfterStart(
  folders: AgentFolderOps,
  provider: Provider,
  providerHome: string,
): AfterStartRead {
  const dir = memoryNoteDir(provider, providerHome)
  return {
    config: folders.readProviderConfig(provider, providerHome),
    memoryNotes: { dir, names: [...(noteNamesIn(dir) ?? [])] },
  }
}

/** The receiving machine supplies its own folders and available tools. */
export function contextForAnotherMachine(context: InstructionContext): InstructionContext {
  const kept = { ...context }
  delete kept.savedMethodsHelp
  delete kept.sharedSkillsDirectory
  delete kept.plugins
  return kept
}

/** The skills as text a server can be sent: the bodies as pairs, since a map is not text. */
export interface WireSkills {
  readonly catalogue: VerifiedBuiltInSkills['catalogue']
  readonly digest: string
  readonly bodies: readonly (readonly [string, string])[]
}

export const skillsAsSent = (skills: VerifiedBuiltInSkills): WireSkills => ({
  catalogue: skills.catalogue,
  digest: skills.digest,
  bodies: [...skills.bodies],
})

const skillsAsReceived = (sent: WireSkills): VerifiedBuiltInSkills => ({
  catalogue: sent.catalogue,
  digest: sent.digest,
  bodies: new Map(sent.bodies),
})

/** What a machine that is to prepare an agent is asked: plain facts, and no path of another machine. */
export interface WirePrepareRequest {
  readonly provider: Provider
  readonly profileId: string
  /** The folder as typed; empty means this profile’s provider home on the server. */
  readonly cwd: string
  readonly context: InstructionContext
  readonly skills?: WireSkills
}

/** What it answers: why not, or what is ready, every path being its own. */
export type WirePrepareAnswer =
  | { readonly refused: string }
  | {
      readonly cwd: string
      readonly providerHome: string
      readonly instructions?: PreparedBeforeStart['instructions']
      readonly builtInSkills?: Omit<PreparedBuiltInSkills, 'isCurrent'>
      readonly savedMethods?: SavedMethodsReading
      /** Read once the folders were ready; the start answer carries them again after the start. */
      readonly config: AfterStartRead['config']
      readonly memoryNotes: AfterStartRead['memoryNotes']
    }

/**
 * What a server runs when the Mac asks it to prepare an agent. `homeOf` is the one rule for a
 * profile's provider home there, which the program's start uses too.
 */
export async function prepareForTheWire(
  folders: AgentFolderOps,
  homeOf: (provider: Provider, profileId: string) => string,
  request: WirePrepareRequest,
): Promise<WirePrepareAnswer> {
  const { provider, profileId } = request
  const providerHome = homeOf(provider, profileId)
  let cwd: string
  try {
    cwd = folders.resolveCwd(profileId, request.cwd.trim() === '' ? providerHome : request.cwd)
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) }
  }
  const { instructions, builtInSkills } = await prepareBeforeStart(
    folders,
    { provider, profileId, cwd, providerHome, context: { ...request.context, cwd } },
    {
      pack: undefined,
      ...(request.skills ? { skills: skillsAsReceived(request.skills) } : {}),
      isCurrent: () => true,
      inUseUntil: Promise.resolve(),
    },
  )
  const savedMethods = folders.readSavedMethodsFor?.(profileId, Date.now())
  const after = readAfterStart(folders, provider, providerHome)
  return {
    cwd,
    providerHome,
    ...(instructions ? { instructions } : {}),
    ...(builtInSkills
      ? { builtInSkills: { context: builtInSkills.context, version: builtInSkills.version } }
      : {}),
    ...(savedMethods ? { savedMethods } : {}),
    ...after,
  }
}
