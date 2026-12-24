import type { AgentFolderOps } from './prepare-agent'
import { providerKnowledge } from './providers/provider-table'
import { profileBundleSpans, thisConversationSpans } from './runtime/factory-text'
import { readSessionInstructions } from './runtime/instructions'
import { profileBundleAt, publishProfileBundle } from './runtime/profile-bundle'
import { readProviderConfig } from './runtime/provider-config'
import { toolsToldInTextFor } from './runtime/tool-families/catalog'
import { brobotWorkspace, workspaceOwnFilesIn } from './runtime/workspace'
import { readSavedMethods, savedMethodsHelp } from './saved-methods'
import type { VerifiedBuiltInSkills } from './skills/built-in-catalogue'
import { prepareBuiltInSkills } from './skills/prepare-built-in-skills'
import { factoryTextOf, type TextPackRead } from './skills/text-pack'

/** What one machine gives the folder operations: where its BroCrew files are, and its own rules. */
interface AgentFolderInputs {
  /** The folder BroCrew keeps its files in on that machine. */
  readonly root: string
  /** Where a profile's provider homes are managed there. */
  readonly providerHomes: string
  /** The folder a profile's saved methods are in. */
  readonly savedMethodsFolder: (profile: string) => string
  readonly resolveCwd: AgentFolderOps['resolveCwd']
  readonly tempFolder?: AgentFolderOps['tempFolder']
  readonly agentFolder?: AgentFolderOps['agentFolder']
  readonly dropUnusedFolder?: AgentFolderOps['dropUnusedFolder']
  /** The built-in skills this build ships. */
  readonly shipped: () => VerifiedBuiltInSkills
  /** The text pack read for a launch that brings none. */
  readonly readTextPack: () => TextPackRead
  /** The shared skills library, which only the machine the person works on has. */
  readonly shared?: Pick<
    AgentFolderOps,
    'sharedSkillsRoot' | 'prepareSharedSkills' | 'beforeSkillDiscovery'
  >
}

/**
 * The folder operations of one machine: the same ones wherever an agent runs. This Mac gives them
 * its own folders; a server gives them its own.
 */
export function agentFoldersOver(inputs: AgentFolderInputs): AgentFolderOps {
  const { root } = inputs
  return {
    resolveCwd: inputs.resolveCwd,
    ...inputs.shared,
    ...(inputs.tempFolder ? { tempFolder: inputs.tempFolder } : {}),
    ...(inputs.agentFolder ? { agentFolder: inputs.agentFolder } : {}),
    ...(inputs.dropUnusedFolder ? { dropUnusedFolder: inputs.dropUnusedFolder } : {}),
    skillsToSend: (pack) => (pack?.kind === 'read' ? pack.pack.skills : inputs.shipped()),
    prepareBuiltInSkills: ({ pack, skills, ...input }) =>
      prepareBuiltInSkills({
        ...input,
        managedRoot: inputs.providerHomes,
        shipped: inputs.shipped,
        ...(skills ? { skills } : pack?.kind === 'read' ? { skills: pack.pack.skills } : {}),
      }),
    readProviderConfig,
    readSavedMethodsFor: (profile, at) => readSavedMethods(inputs.savedMethodsFolder(profile), at),
    readInstructions: (provider, cwd, providerHome, asked, launchPack, use) => {
      // Told where this machine keeps the profile's saved methods, whoever composed the rest.
      const profileFolder =
        asked.profileSlug === null ? undefined : inputs.agentFolder?.(asked.profileSlug, cwd)
      const context = {
        ...asked,
        ...(profileFolder === undefined || profileFolder === cwd ? {} : { profileFolder }),
        ...(inputs.tempFolder ? { tempFolder: inputs.tempFolder() } : {}),
        ...(asked.profileSlug === null
          ? {}
          : { savedMethodsHelp: savedMethodsHelp(inputs.savedMethodsFolder(asked.profileSlug)) }),
      }
      const pack = launchPack ?? inputs.readTextPack()
      const composed = profileBundleSpans(
        pack.kind === 'read' ? { ...context, factoryText: factoryTextOf(pack.pack) } : context,
        provider,
      )
      const bundle =
        use === 'a-launch'
          ? publishProfileBundle(provider, providerHome, composed.text)
          : profileBundleAt(provider, providerHome, composed.text)
      const read = readSessionInstructions({
        provider,
        identity: { profileSlug: context.profileSlug, displayName: context.displayName },
        cwd,
        ...(context.profileFolder === undefined ? {} : { agentFolder: context.profileFolder }),
        providerHome,
        bundle,
        bundleComposed: composed,
        thisConversation: thisConversationSpans(context, toolsToldInTextFor(provider), provider),
        workspaceFile: providerKnowledge[provider].instructions.workspaceFile?.(
          brobotWorkspace(root),
        ),
        workspaceOwnFiles: workspaceOwnFilesIn(root),
      })
      return {
        instructions: read.instructions,
        systemHint: read.systemHint ?? undefined,
        ...(read.firstTurnLead === null ? {} : { firstTurnLead: read.firstTurnLead }),
        memoryLoaded: read.memoryLoaded,
        profileFile: read.profileFile,
        ...(pack.kind === 'none'
          ? {}
          : {
              textPack:
                pack.kind === 'read'
                  ? { folder: pack.pack.folder, refused: null }
                  : { folder: pack.folder, refused: pack.refusal },
            }),
        context,
      }
    },
  }
}
