import type { PromptUpdateBaseline } from '../../../shared/human-answer-contracts'
import { foldProfileName } from '../../../shared/identity'
import { readPluginInstructions, pluginInstructionSection } from '../../plugins/instructions'
import { sha256Hex } from '../../resources/resources'
import { savedMethodsHelp } from '../../saved-methods'
import type { InstructionContext, TheBuildRunning } from '../factory-text'
import type { RuntimeHostDeps } from '../host-dependencies'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { peerActivityText } from '../what-this-app-adds-to-a-turn'
import type { TurnWords } from './turn-words'

/** What LaunchInstructionFacts reaches in RuntimeHost, each read only when called. */
interface LaunchInstructionFactsHost {
  nameByItsWork(conversation: string): string
  profilePeers: TurnWords['profilePeers']
  theServiceAgent(
    profile: string,
  ):
    | { readonly is: 'normal' | 'unknown'; readonly why?: string }
    | { readonly is: 'service'; readonly identity: string; readonly conversation: string | null }
  whatToCallTheConversation(conversation: string): string
}

type LaunchInstructionFactsDeps = Pick<
  RuntimeHostDeps,
  'plugins' | 'readPromptSkills' | 'savedMethodsFolderFor' | 'store' | 'whichBuild'
>

/** What the dynamic instruction layer of a launch is rendered from. */
export class LaunchInstructionFacts {
  constructor(
    private readonly readDeps: () => LaunchInstructionFactsDeps,
    private readonly host: LaunchInstructionFactsHost,
  ) {}

  /** RuntimeHost's wrapped deps, read when used: the leaf is built before RuntimeHost wraps them. */
  private get deps(): LaunchInstructionFactsDeps {
    return this.readDeps()
  }

  theBuildRunning(): TheBuildRunning | null {
    try {
      return this.deps.whichBuild?.() ?? null
    } catch (error) {
      console.warn(`runtime host could not read which build is running: ${errorMessage(error)}`)
      return null
    }
  }

  instructionContext(
    profileId: string | null,
    cwd: string,
    parentSessionId: string | null,
    conversation: string | null,
  ): InstructionContext {
    const profileSlug = profileId === null ? null : foldProfileName(profileId)
    const notes = profileSlug === null ? null : this.deps.store.currentOwnNotesOf(profileSlug)
    const rules = profileSlug === null ? null : this.currentRulesOf(profileSlug)
    const methodsFolder =
      profileSlug === null ? undefined : this.deps.savedMethodsFolderFor?.(profileSlug)
    const peers = profileSlug === null ? null : this.host.profilePeers(profileSlug, conversation)
    return {
      profileSlug,
      displayName:
        profileSlug === null
          ? null
          : (this.deps.store.agentIdentities().find((one) => one.slug === profileSlug)
              ?.displayName ?? null),
      cwd,
      savedMethodsHelp: methodsFolder === undefined ? undefined : savedMethodsHelp(methodsFolder),
      sharedSkillsDirectory: this.deps.readPromptSkills?.()?.root,
      peerRoster: peers === null ? undefined : peerActivityText(peers, false),
      peerRevision: peers?.shown.length ? peers.revision : undefined,
      startedBy: this.promptStarter(parentSessionId),
      root:
        parentSessionId !== null
          ? null
          : conversation === null
            ? 'not-yet-numbered'
            : (this.deps.store.rootOf(conversation)?.label ?? 'not-yet-numbered'),
      ...(profileSlug !== null && this.host.theServiceAgent(profileSlug).is === 'service'
        ? { isAService: true as const }
        : {}),
      configured:
        rules === undefined && profileSlug !== null
          ? this.deps.store.configuredLayerFor(profileSlug)
          : rules?.text.trim() || null,
      ...(rules === undefined ? {} : { rulesVersion: rules?.version ?? 0 }),
      ownNotes:
        profileSlug === null
          ? null
          : {
              version: notes?.current?.version ?? 0,
              text: notes?.current?.text ?? '',
              notes: (notes?.notes ?? []).map(({ id, version }) => ({ id, version })),
            },
      plugins: readPluginInstructions(this.deps.plugins),
      build: this.theBuildRunning(),
    }
  }

  currentRulesOf(profile: string) {
    return this.deps.store.currentOwnInstructionsOf?.(profile)
  }

  promptStarter(parent: string | null): string | null {
    return parent === null
      ? null
      : `${this.host.whatToCallTheConversation(parent)}, ${this.host.nameByItsWork(parent)}`
  }

  promptUpdateBaseline(context: InstructionContext): PromptUpdateBaseline {
    const notes = context.ownNotes?.notes
    return {
      ...(notes === undefined
        ? { notes: String(context.ownNotes?.version ?? 0) }
        : {
            'note:': 'seen',
            ...Object.fromEntries(notes.map(({ id, version }) => [`note:${id}`, String(version)])),
          }),
      rules: String(context.rulesVersion ?? 0),
      plugins: sha256Hex(
        Buffer.from(
          pluginInstructionSection(context.plugins ?? null, context.pluginsRunElsewhere) ?? '',
        ),
      ),
      starter: context.startedBy ?? '',
      ...(context.peerRevision === undefined ? {} : { peers: context.peerRevision }),
      ...Object.fromEntries(
        (this.deps.readPromptSkills?.()?.entries ?? []).map(({ id, revision }) => [
          `skill:${id}`,
          revision,
        ]),
      ),
    }
  }
}
