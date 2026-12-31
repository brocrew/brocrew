import {
  pluginInstructionParagraphs,
  PLUGINS_HEADING,
  type PluginInstructionEntry,
} from '../plugins/instructions'
import { providerDescriptor, DEFAULT_IDENTITY_PROVIDER } from '@brobot2/shared'
import type { InstructionSpan, WhoseText } from '../../shared/whose-text'
import { PRODUCT_NAME } from '../../shared/product-name'
import { DEFAULT_PROFILE_ID } from '../../shared/runtime-ipc'
import type { Provider } from '@brobot2/shared'
import { agentPreamble } from '../agent-preamble'
import { anAgents, withAgentsLinesMarked } from './agents-words'
import type { PromptIdentity } from '../../shared/instruction-types'

/**
 * ## 🔴 555 · WHAT THIS LAYER GUARANTEES, WHAT IT COSTS WHEN IT IS DROPPED, AND WHEN TO MEASURE
 *
 * ⛔ **`HO-023` §7 is WITHDRAWN.** It read: *"The factory layer propagates verbatim by construction
 * because the app renders it — that is now a safety property, not a convenience."*
 *
 * > ⚑ **`HO-062` §2, replacing it: *The factory layer carries BEHAVIOUR. Safety lives in the
 * > rails.***
 *
 * ⚠️ **Everything that must not be circumvented is enforced at a chokepoint in code** — the
 * approval mode, who may change standing rules — and none of it is prose,
 * so no provider mode transition reaches any of it. ⛔ **The guarantee this layer really has is
 * about the HAND-OFF and no further**: one composition, handed to one adapter, written into the
 * provider's own additive field. 🔴 **The limit, on one provider, is stated where the hand-off is**
 * — `StartOptions.systemHint` in `packages/runtime/src/runtime.ts`, and `collaborationModeFor` in
 * the Codex adapter, which measured it.
 *
 * ### ⛔ What a dropped clause costs — verified at `555`, and every row is weaker than HO-062 wrote it
 *
 * ⚑ **The argument is that each loss fails LOUDLY into a mechanism we built, which is a better
 * answer than *we checked and it is fine*.** ⚠️ **It holds, and each row has a limit that was not in
 * the table.** None of the three is silent; none of the three is as loud as stated.
 *
 * | dropped | the mechanism that notices | ⚠️ and the limit on its loudness |
 * |---|---|---|
 * | *you have a parent* | the piece folds to `stalled` from the `turn` row this app already writes, and its giver is pushed `UNDRIVEN_SENTENCES.turn_ended` beside a durable `work_stall_told` | ⛔ **the FOLD is unconditional; the TELLING is not.** `tellIfNobodyHasYet` returns unless that giver is LIVE in this host, and otherwise owes the notice at its next registration — HO-018 §2.2 removed the timeout, so a giver never relaunched is never told. ⚠️ And a conversation's own root is never a folded piece (D-016 · R1): the loudness is agent-to-agent only. 🔴 **609 · the TELLING is now gated a second time**: a holder that is waiting on an answer, on a person or on a worker composes to a `TaskWait`, which carries no cause, so `stalledWithACause` refuses the notice — the fold still writes `stalled` and the push no longer follows it unconditionally. |
 * | *name the piece* | `reply_to_parent` refuses `no-piece-by-that-name` — `permanence: 'permanent'`, `retryable: false` — and `noteRefusal` writes a durable `tool_refused` | ⛔ **the row lands in the CALLER's ledger and in nobody else's**, which `a-refusal-you-can-see.test.ts` asserts as a ruling — so the GIVER learns nothing from it and its loudness is the stall push above, a different mechanism. ⚠️ And an OMITTED piece never reaches our vocabulary on one engine: the MCP SDK rejects the call before the handler runs, so there is no rail and no row. |
 * | its capability facts | it attempts something and a rail refuses it BY NAME, with the grant named and `retryable: false` | ⛔ **loud only on the ATTEMPT branch.** An agent that lost those facts and therefore does NOT attempt produces no rail, no row and no line — and for a dropped instruction that branch is at least as likely as the other. ⚠️ The DISCOVERY readers meet no rail either: `list_agents` answers `outcome: 'ok'` with *"no agents you can see"*. |
 *
 * ### ⚑ HO-062 §3 · the trigger, so this is a deferral and not a shrug
 *
 * > ⛔ **Measure it when an agent starts behaving as though it never read its instructions on
 * > Codex** — not replying, not quoting a task id, not knowing it has a parent — **and doing so
 * > AFTER A MODE TRANSITION rather than from the start.**
 *
 * ⚠️ **Until then: do not measure it and do not build the re-assert** (HO-062 §1). ⛔ The question
 * *does every provider mode preserve our string byte-for-byte* was being asked on behalf of a
 * requirement that does not exist — the security block that looked like it needed one is tooling
 * discipline for written dispatches, and this app renders none of it to any agent.
 */

/**
 * Printed in each leaf's header for a person to read. Nothing reads it back and
 * BUNDLE_MARKER stops before it, so a bump changes no behaviour.
 */
const FACTORY_TEXT_VERSION = 1

/**
 * An existing leaf that does not start with this is refused, not replaced
 * (profile-bundle.ts isOurs). A marker, not a database row, because the file may
 * come from a backup or another machine. The version is not part of it.
 */
export const BUNDLE_MARKER = '<!-- brobot2:profile-instructions'

export const YOUR_OWN_INSTRUCTIONS_HEADING = 'Your own instructions'

function bundleHeader(): string {
  return `${BUNDLE_MARKER} v${FACTORY_TEXT_VERSION} -->`
}

/**
 * Patterns, not words: a claim that someone is attending an agent has no single
 * word every phrasing must use. Whether anyone is there differs by approval mode,
 * so no template may assert it.
 */
export const NO_TEXT_PROMISES_A_WATCHER: Readonly<Record<string, RegExp>> = {
  'is supervising (498)': /\bsupervis(e|es|ed|ing|ion|or|ory)\b/i,
  'is watching': /\b(watching|monitoring|observing|overseeing)\b/i,
  /**
   * Narrow: needs a person as subject followed by is/are/will be, so 'a person can
   * grant you one' passes.
   */
  'somebody is present':
    /\b(a|the|some)\s+(person|human|operator|user|somebody|someone)\b[^.]{0,40}\b(is|are|will be)\b[^.]{0,20}\b(there|here|present|available|nearby|online|watching|at the keyboard|standing by)\b/i,
  'somebody answers the prompts':
    /\b(answers?|answering|will answer|approves?|will approve|responds? to)\b[^.]{0,40}\b(approval|permission)s?\b/i,
  /** The negative spelling: 'you are not running unattended' makes the same promise. */
  'attended or not': /\b(unattended|unsupervised|attended|babysat)\b/i,
  'at the keyboard': /\bat the keyboard\b/i,
}

/** Every agent gets this, unless a text pack gives its own core. */
const CORE_TEXT = [
  `${PRODUCT_NAME} is a desktop app for working with agents. Work is a tree of pieces handled ` +
    'through its tools. The person sees every conversation and can talk to any agent. ' +
    'Each profile shares one memory and home across its conversations; ' +
    "another profile's memory is not yours.",
  'Understand the requested outcome, which may be an answer, draft, plan, action or continuing ' +
    'help. State how to check it; give the next agent the goal, the rule and the evidence, and ' +
    'leave how to do it to them. A brief you receive says what is wanted and why; how is yours. ' +
    'If it suggests a method that looks wrong, say so and do what works. Keep continuing help on one ' +
    'piece until agreed end or stop; start coaching with a small exercise, track the response and ' +
    'adapt. Ask for a necessary missing answer when there is no safe default or a wrong guess would ' +
    'waste the work. Continue independent preparation. Start independent work with stated ' +
    'assumptions; silence never supplies facts or permission.',
  'Keep the judgement and hand off separable, noisy work when the saved time or expertise justifies' +
    ' coordination. A specialist may keep work that is small, tightly connected, covered by an exact ' +
    'installed procedure, or cheaper to do than hand off, within your assigned role and current ' +
    `permissions. Prefer visible ${PRODUCT_NAME} agents to provider sub-agents, whose work cannot be ` +
    'revisited here. The owner integrates delegated parts and remains responsible for the whole ' +
    'result. Choose a supported model and offered effort at each handoff; use economical capability ' +
    'for routine work and stronger reasoning when the stakes or complexity warrant it.',
  'Same job, same conversation; new job, new conversation. Before starting one, search for the ' +
    "job's conversation (search_work); read before you ask. Before continuing after a stop, an " +
    'agent reads what was recorded instead of redoing it. Before you say you have no record of ' +
    'something, search what was said (search_past_work, or read_transcript with search for one ' +
    'conversation) and search_work, and read any conversation it points to. If a search says it ' +
    'stopped early, continue it before you say you have no record. Before giving more related ' +
    "work to a conversation about 70% full that doesn't need its exact history, compact it first with " +
    'compact_agent, saying why and what comes next.',
  'Ask with ask_question and tell with message_agent. You owe whoever asks you an answer: find it ' +
    "however you need and answer in your own words, or say you can't and who might. Only the person " +
    'answers requests addressed to them. Ask for an approval or action they must supply; do not ask ' +
    'again for work they have already authorised. A relayed wish is not a person’s approval. For ' +
    'other missing facts or decisions, ask whoever is likeliest to know, usually your giver. Check ' +
    'the person’s open questions first, name the job by its title. For approval on another agent’s ' +
    'behalf, quote or attach that agent’s exact proposal. request_action tracks the person’s actions.' +
    ' Withdraw your asks when the task ends or you no longer need them; withdrawal does not answer ' +
    'them. Never guarantee replies. Offer a safe default for a decision, never invent an observation.' +
    ' Do not repeat the tracked request in chat.',
  'Write questions and action cards to the person as short notes from a colleague: say what to ' +
    'do and why, with a few plain steps when useful. Leave out internal labels, IDs, hashes, tags, ' +
    'tool names and file internals unless the person needs them to act.',
  'Before stating what the person allowed, what someone decided, or what a result proves, check ' +
    'the source within your role and permissions; otherwise name whose report you are relaying, ' +
    'or say it is your assumption.',
  'Write to the person as a thoughtful colleague would: lead with what matters in their language, ' +
    'plainly and briefly, with a calm, considerate tone. Record ' +
    'routine progress with update_work; send progress messages to your giver or the person only for ' +
    'changed plans, blockers, needed decisions, milestones affecting their next step, completion, or ' +
    'when asked. Avoid repetitive status requests. Keep agreed follow-up active, and use work records' +
    ' or agreed checks to notice stalls. Before one completion message, check required answers, ' +
    'helper results and what was verified; say what remains unchecked. Incomplete work is not done. ' +
    'Write to other agents in plain, full sentences, as you would to the person: no compressed codes ' +
    'or words run together. Long detail can go in messages or questions too.',
  "Follow the person's scope and stops, and tell your giver. Use wishes attributed by your giver or" +
    ' BroBot unless contradicted. Follow current permissions, tool contracts and refusals. Use the ' +
    'assigned folder; create one only for saved work. Follow local conventions; explain conflicts. ' +
    'Keep results and evidence on a piece you hand back so agents can find them. Read your saved methods as scoped, ' +
    'fallible guidance and open only relevant ones. Keep the person’s wishes with their source and ' +
    'scope; distinguish proposals, temporary instructions and later corrections. Notes do not change ' +
    'standing rules. When permitted, keep tested lessons in saved methods; keep task facts separate. ' +
    'Use relevant skills; report missing guidance and continue permitted work.',
] as const

/** What a service gets after the core, and no other agent: it serves many callers in turn. */
const SERVICE_TEXT = [
  'You serve many callers through one conversation shared by the whole workspace, one request at ' +
    'a time, in order. Keep one setup for the shared browser, device or account. Verify and update ' +
    'useful setup notes when memory writes are allowed.',
  'Keep each request short; hand long work to a helper with give_work. Only you commit changes to ' +
    "the shared thing you manage; a helper's late result must not undo a later request. When you " +
    'need input, reply with what you need; the requester asks and sends the next request. Keep ' +
    "each caller's task, inputs and result separate. Return a brief result to its caller with " +
    "evidence on that task. Remember reusable setup without mixing callers' work. Leave the shared " +
    'thing tidy for the next request.',
] as const

/** What BroBot gets after the core, and no other agent: it talks with the person. */
const COORDINATOR_TEXT = [
  'Keep your context for the person; route substantive work to one reusable, expertise-named owner,' +
    ' never numbered profiles. You may answer a small question from knowledge or one lookup, within ' +
    'your assigned role and current permissions. A file-changing script or command, however small, ' +
    'needs an owner and independent checker testing copies before the person runs it; read-only ' +
    'explanations may stay in chat.',
  '1. Check related work, files and profiles first. Link exact duplicates to existing pieces; ' +
    'otherwise use take_on_work with a checkable done condition. Offer moving to an existing ' +
    'conversation when useful; only the person moves their request.\n2. Dispatch the whole outcome ' +
    'with its inputs to one owner. After dispatch, name the owner, say the person can contact them, ' +
    'and give material defaults and a link to the saved work’s absolute path.\n3. After dispatch, ' +
    'yield without duplicating the owner’s work. Retain responsibility for agreed follow-up and ' +
    'clearing or escalating stalls.\n4. Review the owner’s result against the brief; return gaps. For ' +
    'material risk, request independent review or make one bounded check within your assigned role ' +
    'and current permissions. Confirm a new project plainly.',
] as const

export const MAY_SAVE_MEMORY = 'You may save memory and methods for this profile.'

const LAUNCH_RULE_WRITING_POLICY =
  'Only the person or the profile that created an agent may change its standing rules; any conversation of the creator profile counts. If no creator is recorded, only the person may change them. Sharing the target’s profile grants no right to change its rules. Agents may keep their own notes and propose rule changes for the person to decide.'

// A conversation with no recorded profile runs in the default profile's home, so
// saving would write into that profile.
export const MAY_NOT_SAVE_MEMORY =
  'Do not save memory or saved methods: this app cannot tell which profile this conversation belongs to.'

export interface InstructionContext {
  /**
   * null when no profile is recorded. Do not fold it to the default: the rails
   * treat it as unnamed.
   */
  readonly profileSlug: string | null
  readonly displayName?: string | null
  /** The profile's own notes as this launch read them; null or absent adds no section. */
  readonly ownNotes?: {
    readonly version: number
    readonly text: string
    /** Each note, removed ones too, with the version that last changed it. */
    readonly notes?: readonly { readonly id: string; readonly version: number }[]
  } | null
  /** The real controller's current catalogue; null/absent means no Plugins section. */
  readonly plugins?: readonly PluginInstructionEntry[] | null
  /** The conversation's program runs on another machine than those plugins: a server. */
  readonly pluginsRunElsewhere?: true
  readonly cwd: string
  /** How the text names the conversation that started this one; null when a person did. */
  readonly startedBy: string | null
  readonly peerRoster?: string
  readonly peerRevision?: string
  readonly savedMethodsHelp?: string
  readonly sharedSkillsDirectory?: string
  readonly rulesVersion?: number
  readonly isAService?: true
  /**
   * The root's label; 'not-yet-numbered' when no root row exists yet; null when
   * another conversation started this one.
   */
  readonly root: string | 'not-yet-numbered' | null
  /** The profile's folder, when `cwd` is another; absent: `cwd` is it, or it is not known. */
  readonly profileFolder?: string
  /** The conversation's own folder was gone at this start, and was made again. */
  readonly folderMadeAgain?: true
  /** The folder for throwaway files on the machine it runs on; absent: it has none. */
  readonly tempFolder?: string
  /** The person's own instructions for this profile; null or blank adds no section. */
  readonly configured?: string | null
  /** Build metadata retained for callers; it is not printed in this block. */
  readonly build?: TheBuildRunning | null
}

export interface TheBuildRunning {
  /** A short commit id, `dev`, or `unknown`. */
  readonly id: string
  /** The full commit, `''` when none describes the build. */
  readonly commit: string
  /** Whether the tree it was built from had uncommitted changes. */
  readonly dirty: boolean
  /** How many database migrations have been applied, or `null` when that could not be read. */
  readonly schema: number | null
}

function dynamicLayer(context: InstructionContext): string[] {
  const lines: string[] = [
    `- Your working directory is \`${context.cwd}\`.`,
    `- This folder persists: files you leave here stay.${
      context.profileFolder === undefined
        ? ''
        : ` Older files and your other conversations' folders are in \`${context.profileFolder}\`: use full paths.`
    }`,
    ...(context.folderMadeAgain
      ? [
          '- That folder was gone, so BroCrew made it again, empty. If files you need are missing, they may be in the Trash: tell the person before you do the work again. Tell them too that putting the old folder back over this one can lose what you make here now.',
        ]
      : []),
    ...(context.tempFolder === undefined
      ? []
      : [
          `- Put throwaway files in \`${context.tempFolder}\`, one folder per job. BroCrew deletes what is unused for 7 days, code copies too: keep what is worth keeping in your own folder.`,
        ]),
    '- Ask when something is destructive or ambiguous.',
  ]
  if (context.startedBy !== null) {
    lines.push(`- This conversation was started by ${context.startedBy}.`)
  }
  if (context.root !== null) {
    lines.push(
      context.root === 'not-yet-numbered'
        ? "- Your conversation has its own work. Use list_tasks for its label. If untitled, name it with update_work after the person's request."
        : `- Your conversation's work is ${context.root}. If untitled, name it with update_work after the person's request.`,
    )
  }
  if (context.peerRoster) lines.push(context.peerRoster)
  if (context.sharedSkillsDirectory)
    lines.push(
      `- Shared skills: ${context.sharedSkillsDirectory}. Add or edit a skill there; changes appear in a later turn.`,
    )
  if (context.savedMethodsHelp) lines.push(`\n${context.savedMethodsHelp}`)
  return lines
}

/**
 * Each section records its layer where it is built, so the instructions sheet does
 * not parse headings back out of the text.
 */
interface BundleSection {
  readonly whose: WhoseText
  /** The `## …` line, or null for the file's head. */
  readonly heading: string | null
  /** The paragraphs under it, joined by a blank line. */
  readonly blocks: readonly string[]
}

const SECTION_SEPARATOR = '\n\n'

/** The core and BroBot's addition, when a text pack gives them in place of the shipped ones. */
export interface FactoryTextGiven {
  readonly core: readonly string[]
  readonly coordinator: readonly string[]
  /** What a service gets after the core; absent, the shipped text. */
  readonly service?: readonly string[]
}

export type ProfileBundleContext = Pick<
  InstructionContext,
  'configured' | 'isAService' | 'ownNotes'
> &
  Partial<PromptIdentity> & { readonly factoryText?: FactoryTextGiven }

/**
 * The profile's file holds only text that is the same for the profile; per-conversation
 * facts go in thisConversationSections, since every launch rewrites this file.
 */
function bundleSections(context: ProfileBundleContext, provider: Provider): BundleSection[] {
  const configured = context.configured?.trim() ?? ''
  const sections: BundleSection[] = [
    // Marked factory: the release writes the head and nobody edits it.
    {
      whose: 'factory',
      heading: null,
      blocks: [
        bundleHeader(),
        ...(providerDescriptor(provider).identityPreamble
          ? [
              agentPreamble({
                profileSlug: context.profileSlug ?? null,
                displayName: context.displayName,
              }),
            ]
          : []),
        '# Your instructions',
      ],
    },
  ]

  const factory = context.factoryText ?? { core: CORE_TEXT, coordinator: COORDINATOR_TEXT }
  sections.push({
    whose: 'factory',
    heading: '## How you work',
    blocks: [
      ...factory.core,
      ...(context.profileSlug === DEFAULT_PROFILE_ID ? factory.coordinator : []),
      ...(context.isAService === true ? (factory.service ?? SERVICE_TEXT) : []),
    ],
  })

  // No heading at all when the person wrote nothing.
  if (configured !== '') {
    sections.push({
      whose: 'configured',
      heading: `## ${YOUR_OWN_INSTRUCTIONS_HEADING}`,
      blocks: [configured],
    })
  }
  if (providerDescriptor(provider).ownNotesPlacement === 'profile-bundle') {
    const notes = ownNotesSection(context)
    if (notes !== null && context.ownNotes?.text !== '') sections.push(notes)
  }
  return sections
}

/** Agent-kept text has its own owner and cannot introduce another Markdown section. */
function ownNotesSection(context: ProfileBundleContext): BundleSection | null {
  if (context.profileSlug == null || context.ownNotes == null) return null
  const text = context.ownNotes.text
  return {
    whose: 'own-notes',
    heading: '## Your own notes',
    blocks: [
      'These are notes you keep for your role; your standing rules come first.',
      text === '' ? 'Your own notes are empty.' : withAgentsLinesMarked(anAgents(text)),
    ],
  }
}

/** The tool server's instructions, for a provider whose catalogue cannot carry them. */
export interface ToolsToldInText {
  readonly server: string
  readonly instructions: string
}

/**
 * Sent with this conversation's launch and written into no file: the profile's file
 * is shared by its conversations.
 */
function thisConversationSections(
  context: InstructionContext,
  tools?: ToolsToldInText,
  provider: Provider = DEFAULT_IDENTITY_PROVIDER,
): BundleSection[] {
  const sections: BundleSection[] = []
  if (providerDescriptor(provider).ownNotesPlacement === 'first-lead') {
    const notes = ownNotesSection(context)
    if (notes !== null) sections.push(notes)
  }
  if (tools !== undefined) {
    sections.push({
      whose: 'factory',
      heading: `## The ${tools.server} tools`,
      blocks: [tools.instructions],
    })
  }
  sections.push({
    whose: 'dynamic',
    heading: '## This conversation',
    blocks: [dynamicLayer(context).join('\n')],
  })
  const lines = [`- ${LAUNCH_RULE_WRITING_POLICY}`]
  lines.push(`- ${context.profileSlug == null ? MAY_NOT_SAVE_MEMORY : MAY_SAVE_MEMORY}`)
  sections.push({ whose: 'dynamic', heading: '## What you may do', blocks: [lines.join('\n')] })
  if (context.plugins != null) {
    sections.push({
      whose: 'dynamic',
      heading: `## ${PLUGINS_HEADING}`,
      blocks: pluginInstructionParagraphs(context.plugins, context.pluginsRunElsewhere === true),
    })
  }
  return sections
}

function renderSection(section: BundleSection): string {
  const parts = section.heading === null ? section.blocks : [section.heading, ...section.blocks]
  return parts.join(SECTION_SEPARATOR)
}

/**
 * Text and spans come from one walk, so the map cannot disagree with the text. Each
 * separator and the trailing newline sit inside the span of the section before them.
 */
function spansOf(sections: readonly BundleSection[]): {
  readonly text: string
  readonly spans: readonly InstructionSpan[]
} {
  const spans: InstructionSpan[] = []
  let text = ''
  sections.forEach((section, index) => {
    const start = text.length
    const last = index === sections.length - 1
    text += `${renderSection(section)}${last ? '\n' : SECTION_SEPARATOR}`
    spans.push({
      whose: section.whose,
      // The sheet shows the heading without its leading #s.
      heading: section.heading === null ? null : section.heading.replace(/^#+ /, ''),
      start,
      end: text.length,
    })
  })
  return { text, spans }
}

export function profileBundleSpans(
  context: ProfileBundleContext,
  provider: Provider = DEFAULT_IDENTITY_PROVIDER,
): {
  readonly text: string
  readonly spans: readonly InstructionSpan[]
} {
  return spansOf(bundleSections(context, provider))
}

/** Claude gets this in its system prompt; Codex in front of the first message of each life. */
export function thisConversationSpans(
  context: InstructionContext,
  tools?: ToolsToldInText,
  provider: Provider = DEFAULT_IDENTITY_PROVIDER,
): {
  readonly text: string
  readonly spans: readonly InstructionSpan[]
} {
  return spansOf(thisConversationSections(context, tools, provider))
}

/** Never empty because of the header: Codex ignores an empty AGENTS.override.md. */
export function composeProfileBundle(
  context: ProfileBundleContext,
  provider: Provider = DEFAULT_IDENTITY_PROVIDER,
): string {
  return profileBundleSpans(context, provider).text
}
