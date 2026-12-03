import type { PromptUpdateBaseline } from '../../../shared/human-answer-contracts'
import { foldProfileName } from '../../../shared/identity'
import { readPluginInstructions, pluginInstructionSection } from '../../plugins/instructions'
import { sha256Hex } from '../../resources/resources'
import { savedMethodsHelp } from '../../saved-methods'
import type { InstructionContext, TheBuildRunning } from '../factory-text'
import type { RuntimeHostDeps } from '../host-dependencies'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { peerActivityText, type OtherConversations } from '../what-this-app-adds-to-a-turn'

/** What LaunchInstructionFacts reaches in RuntimeHost, each read only when called. */
interface LaunchInstructionFactsHost {
  nameByItsWork(conversation: string): string
  profilePeers(
    profile: string,
    id: string | null,
  ): OtherConversations & { readonly revision: string }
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

  /** ⚑ **F006** — {@link RuntimeHostDeps.whichBuild}, or `null`: a read that fails costs the line. */
  theBuildRunning(): TheBuildRunning | null {
    try {
      return this.deps.whichBuild?.() ?? null
    } catch (error) {
      console.warn(`runtime host could not read which build is running: ${errorMessage(error)}`)
      return null
    }
  }

  /**
   * 🔴 **Everything the dynamic instruction layer is rendered from, read once per launch** (377).
   *
   * ⛔ **One builder for both paths, and that is the whole reason it is a method.** `370` measured
   * that fresh start and cold resume *"call the same reader seam"* — so two constructions of this
   * object would be two answers to *what is this conversation*, and the one a person would never see
   * is the resume. ⚑ `373` made the parent relationship survive a restart; this is what makes the
   * SENTENCE about it survive one.
   *
   * ⚠️ **An absence is a real value.** An adopted session with no profile at all renders as *nobody
   * has said* rather than as a default.
   */
  instructionContext(
    profileId: string | null,
    cwd: string,
    parentSessionId: string | null,
    /**
     * ⚑ **D-016 · the conversation, once it has a row** — its root is read by it. `null` on a first
     * launch, whose row (and root) is written after these instructions.
     */
    conversation: string | null,
  ): InstructionContext {
    // ⚠️ **Folded, because the identity's own name is folded** (238). `profileId` keeps the exact
    // directory spelling a launch used, and telling an agent it is `Developer` while every surface
    // that grants it anything says `developer` is two names for one thing.
    const profileSlug = profileId === null ? null : foldProfileName(profileId)
    const notes = profileSlug === null ? null : this.deps.store.currentOwnNotesOf(profileSlug)
    const rules = profileSlug === null ? null : this.currentRulesOf(profileSlug)
    const methodsFolder =
      profileSlug === null ? undefined : this.deps.savedMethodsFolderFor?.(profileSlug)
    const peers = profileSlug === null ? null : this.host.profilePeers(profileSlug, conversation)
    return {
      // ⛔ **`null` is passed on rather than folded to the default**, found reviewing this diff.
      // `reopenSession` DOES fold it that way one line up — for the DIRECTORY, because an adopted
      // conversation has to be reopened in some home — but the slot keeps the null, so every rail
      // treats such a session as an identity it cannot name. ⚠️ Telling it *"you are running as
      // <the default slug>"* would hand it BroBot's name while the gates give it nobody's grants.
      // ⛔ **620 · that slug was spelled `default` here and `592` renamed it**, which made the
      // sentence false in the one direction that matters: `default` is nobody's name now.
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
      // 🔴 **D-016 · its own root, when a person started it** (plan §3.10) — the label, or
      // `'not-yet-numbered'` on a first launch: the root is written with the conversation's row, by
      // `store.create`, which runs after this read. ⚠️ `null` for a conversation another one started:
      // it owns no root.
      root:
        parentSessionId !== null
          ? null
          : conversation === null
            ? 'not-yet-numbered'
            : (this.deps.store.rootOf(conversation)?.label ?? 'not-yet-numbered'),
      ...(profileSlug !== null && this.host.theServiceAgent(profileSlug).is === 'service'
        ? { isAService: true as const }
        : {}),
      /**
       * 🔴 **582 · the `configured` layer, FED — `HO-063` gap 4, and the seam `377` left open.**
       *
       * ⛔ **This is the whole of *every launch renders it*.** `composeProfileBundle` has rendered
       * `## Your own instructions` since `377` and no production call site has ever supplied the
       * field; the store's `configuredLayerFor` is now the one that does, on both the create path
       * and the resume path, because both compose through this method.
       *
       * ⚑ **`null` when this app cannot name the identity**, for {@link InstructionContext.profileSlug}'s
       * reason two fields up: an adopted conversation carries no profile, so there is nobody whose
       * rules these would be.
       *
       * ⛔ **No fallback here.** A person's rules cannot exist before the row
       * does — writing one is refused for a slug with no row (`SessionStore.writeOwnInstructions`) —
       * so *no row* and *no rules* are the same answer.
       */
      configured:
        rules === undefined && profileSlug !== null
          ? this.deps.store.configuredLayerFor(profileSlug)
          : rules?.text.trim() || null,
      ...(rules === undefined ? {} : { rulesVersion: rules?.version ?? 0 }),
      ownNotes:
        profileSlug === null
          ? null
          : { version: notes?.current?.version ?? 0, text: notes?.current?.text ?? '' },
      plugins: readPluginInstructions(this.deps.plugins),
      // ⚑ **F006 — which build is running**, as the window's title bar says it.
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
    return {
      notes: String(context.ownNotes?.version ?? 0),
      rules: String(context.rulesVersion ?? 0),
      plugins: sha256Hex(Buffer.from(pluginInstructionSection(context.plugins ?? null) ?? '')),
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
