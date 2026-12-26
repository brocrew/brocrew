import { ABriefThatDidNotArrive, AGiveThatGaveNothing } from '../session-unavailable'
import { RecordWriteFailed } from '../record-write'
import { sendOverflowSaid } from '../send-overflow'
import {
  type AgentToolAnswer,
  type AgentToolDefinition,
  toolArgumentsAtHandler,
} from '@brobot2/runtime'
import { type AgentToolHost } from './host'
import {
  CREATED_UNDER_ITS_PROFILE_NAME,
  ITS_RULES_ARE_SAVED,
  createdAndNamed,
  createdWithTheName,
} from '../agent-tool-answer-words'
import { type Caller } from '../conversation-caller'
import { HELD_FORMS_WITH_EXTENSIONS_SAID } from '../../../shared/documents'
import {
  DEFAULT_PROFILE_ID,
  type NewAgent,
  PATH_SEGMENT_RULE,
  isPathSegment,
  AGENT_DISPLAY_NAME_CHARS,
} from '../../../shared/runtime-ipc'
import { OWN_INSTRUCTIONS_CHARS } from '../../../shared/own-instructions'
import { PIECE_TITLE_CHARS } from '../../../shared/piece-called'
import { OFFERED_PROVIDERS, ProviderConnectionUnavailable, type Provider } from '@brobot2/shared'
import { TOOL_INPUT_ENUMS, type ToolName, documentedToolEnum, agentToolInput } from './catalog'
import { whatADeliveryMet } from './delivery'
import { WORK_FIELD_WORDS } from '../../../shared/work-fields'
import { answer, itsLabelIsNotUsed, refusalAnswer, sendAnswer } from './answers'
import { carryRailRefusal, refusalSaid, refuseTool, type PublishedRefusal } from './refusals'
import { z } from 'zod'
import { LONG_TEXT_SAID } from '../../../shared/text-budgets'
import { agentDisplayName } from '../ipc-input'

interface CreateAgentArguments {
  /** The name. Folded, globally unique, and refused if it is taken in any spelling. */
  readonly profile_slug: string
  /** Absent: the creator's provider. */
  readonly provider?: Provider
  /** Absent writes no rules; '' writes an empty first version. */
  readonly rules?: string
  /** The human name the person asked for. Absent or blank: this app picks one. */
  readonly display_name?: string
  /** Absent means normal. A service has one conversation its callers share. */
  readonly kind?: 'normal' | 'service'
  readonly connectionId?: string
  readonly model?: string
  readonly effort?: string
}

const CREATE_SLUG_ARGUMENT = 'profile_slug' satisfies keyof CreateAgentArguments

const CREATE_PROVIDER_ARGUMENT = 'provider' satisfies keyof CreateAgentArguments

const CREATE_RULES_ARGUMENT = 'rules' satisfies keyof CreateAgentArguments

const CREATE_KIND_ARGUMENT = 'kind' satisfies keyof CreateAgentArguments

const CREATE_DISPLAY_NAME_ARGUMENT = 'display_name' satisfies keyof CreateAgentArguments

/** The advertised input satisfies this type, so both name the same keys. */
interface GiveWorkArguments {
  readonly definition_of_done: string
  /** The agent, by profile — as `list_profiles` names it. */
  readonly profile: string
  readonly title: string
  readonly brief: string
  /** The piece folder: a fresh conversation starts there; an existing one gets a grant. */
  readonly folder?: string
  /** "new", or the address of the conversation that continues the job. */
  readonly to?: string
  /** The job's name: required for a new conversation; a new title for an existing one. */
  readonly conversation_title?: string
  /** The caller's own task to hang this under, by label or id. */
  readonly under?: string
  readonly provider?: Provider
  readonly connectionId?: string
  /** Files handed over with the work, kept as the piece's inputs. */
  readonly resources?: readonly string[]
  /** The model that conversation runs on, from this piece on. */
  readonly model?: string
  readonly effort?: string
  /** A new conversation of the default profile for a lasting area, at the top level. */
  readonly top_level?: boolean
}

export function createGiveWorkTool(
  host: Pick<AgentToolHost, 'giveWork' | 'receiptForSend'>,
  by: Caller,
  theModels: string,
  theEfforts: string,
  launchedOrSaid: (
    args: Record<string, unknown>,
    run: () => Promise<AgentToolAnswer>,
  ) => Promise<AgentToolAnswer>,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'give_work',
    handlerOwnsMissingInput: true,
    description: `Give a profile a task. to: "new" starts a new conversation for a new job; name it in conversation_title. A conversation's task label adds a new task there; the labelled task keeps its outcome. Same job, same conversation; a task ending is no reason to start another conversation. Before choosing "new" for a known job, search the profile's conversations. For a service, use its conversation address or give by profile alone. under names your task this belongs to. Give a title, brief and definition_of_done. Hand files with resources. The brief names their ids for read_document. ${LONG_TEXT_SAID} Every valid give records its task and conversation before starting the provider. If starting fails, the work is kept; use the returned address to continue. A new conversation names its connection and model, and an effort if you want one; nothing starts on a default, and a give that leaves either out is refused with the choices listed. An existing conversation keeps its provider. Its model and effort can change from this task on. A busy conversation still takes the task. Before giving more to a conversation about 70% full that doesn't need its exact history, compact it first with compact_agent, saying why and what comes next. New work brings an archived conversation back. The receipt names the recipient, conversation and sent/held state, or the recorded failure and recovery. The structured answer includes any stalled tasks you gave it.`,
    input: agentToolInput({
      profile: z
        .string()
        .describe(
          'Which agent to give it to — a name list_profiles gives. It must exist; create_agent makes one.',
        ),
      title: z
        .string()
        .describe(
          `What the task is called: one line, at most ${String(PIECE_TITLE_CHARS)} characters.`,
        ),
      definition_of_done: z.string().describe(WORK_FIELD_WORDS.condition),
      brief: z.string().describe(WORK_FIELD_WORDS.brief),
      folder: z
        .string()
        .optional()
        .describe(
          "A folder for this task: any that exists; a relative path is read from your own working directory. A new conversation works in the task's folder, or else in a new one of its own. An existing conversation keeps its own working folder and may also use the task's folder while the task is open.",
        ),
      to: z
        .string()
        .optional()
        .describe(
          `Where the task goes: "new" for a new conversation of that profile, or a conversation by any of its task labels (W4.1621). For a service, you can omit to and name its profile alone. A label names that task’s conversation: the work becomes a new task there, and the labelled task keeps its outcome.`,
        ),
      conversation_title: z
        .string()
        .optional()
        .describe(
          'With to: "new", the new conversation’s title: the job, not this task, short, distinguishing word first ("DEV-78078", "Lisbon trip, March"). Required with to: "new". With an existing conversation, leave it out unless the job has outgrown its title; then give the new one.',
        ),
      under: z
        .string()
        .optional()
        .describe(
          'Your own task this belongs to, by its label (W1.2) or id. Leave it out to put it under the one task you hold — holding several, the one the words that began this turn were about; holding none, your own conversation’s work. A task whose brief has not reached you yet is never chosen for you. list_tasks names them.',
        ),
      provider: documentedToolEnum(
        TOOL_INPUT_ENUMS['give_work:provider'],
        'Optional. For a new conversation, use the named connection’s provider or leave this out. An existing conversation keeps its provider.',
        'Leave it out to use the named connection’s provider.',
      ).optional(),
      connectionId: z
        .string()
        .optional()
        .describe(
          'Required for a new conversation. Name a connection or give its ID. Call list_profiles for current connections. An existing conversation keeps its connection.',
        ),
      resources: z
        .array(z.string())
        .optional()
        .describe(
          `Files to hand over with the work — ${HELD_FORMS_WITH_EXTENSIONS_SAID} — anywhere; a relative path is read from your own working directory. Each is copied and hashed and kept as one of the piece\u2019s inputs, and the brief names each by its id; one that cannot be kept refuses the whole give, and nothing is given.`,
        ),
      model: z
        .string()
        .optional()
        .describe(
          'The model from this task on. The provider decides which models it accepts. Required for a new conversation; an existing one keeps what it runs on when you leave it out.' +
            theModels,
        ),
      effort: z
        .string()
        .optional()
        .describe(
          'The reasoning effort to ask the provider for. Leave it out to keep its effort when the model offers it, else the model\u2019s own default.' +
            theEfforts,
        ),
      top_level: z
        .boolean()
        .optional()
        .describe(
          `true starts a new ${DEFAULT_PROFILE_ID} conversation at the top level, only for a lasting area or role, never a temporary job.`,
        ),
    } satisfies Readonly<Record<keyof GiveWorkArguments, z.ZodType>>),
    call: (args) =>
      launchedOrSaid(args, async () => {
        args = toolArgumentsAtHandler(args)
        // Pass args unchanged, so the door's .strict() schema refuses an unknown key by name.
        let given: Awaited<ReturnType<AgentToolHost['giveWork']>>
        try {
          given = await host.giveWork(args, by)
        } catch (error) {
          if (error instanceof RecordWriteFailed) {
            return refusalAnswer({
              ...refuseTool('work-record-unavailable'),
              reason: 'This conversation could not save the change.',
            })
          }
          if (error instanceof AGiveThatGaveNothing) {
            const failed = error.cause
            return itsLabelIsNotUsed(
              failed instanceof ABriefThatDidNotArrive
                ? whatADeliveryMet(failed.cause, failed.to, 'give_work')
                : await launchedOrSaid(args, () => Promise.reject(failed)),
              error.label,
            )
          }
          // Answered as message_agent answers a delivery; anything else goes to launchedOrSaid.
          if (error instanceof ABriefThatDidNotArrive) {
            return whatADeliveryMet(error.cause, error.to, 'give_work')
          }
          throw error
        }
        if (!given.ok) {
          const { refusal } = given
          // A ResourceRefusal already carries outcome, so it is spread unchanged.
          const carried = 'outcome' in refusal ? { ...refusal } : carryRailRefusal(refusal)
          return answer(carried, `refused (${refusal.rail}): ${refusal.reason}`)
        }
        const { receipt, said } = host.receiptForSend({
          recorded: { kind: 'task', id: given.piece, taskLabel: given.label },
          to: given.owner,
          profile: given.profile,
          targetKind: given.targetKind,
          ...(given.lastActiveAt === undefined ? {} : { lastActiveAt: given.lastActiveAt }),
          state: given.recipientState,
          attachments: given.inputs.map((file) => {
            const overflow = given.overflow?.find((part) => part.file.resource === file.resource)
            return overflow === undefined ? file : { ...file, overflowField: overflow.field }
          }),
        })
        const folder = given.givenFolder
        const folderProblem =
          given.folderNotGranted === null
            ? ''
            : ` Folder could not be granted: ${given.folderNotGranted}.`
        const stalled = given.stalled ?? []
        const overflow = given.overflow?.map(sendOverflowSaid).join('') ?? ''
        return answer(
          {
            outcome: 'ok',
            piece: given.piece,
            label: given.label,
            agent: given.owner,
            profile: given.profile,
            delivery: given.delivery,
            receipt,
            started: given.runsOn.how === 'started',
            runs_on: { model: given.runsOn.model, effort: given.runsOn.effort },
            ...(given.queuedBehind === undefined ? {} : { queued_behind: given.queuedBehind }),
            ...(given.inputs.length === 0 ? {} : { inputs: given.inputs }),
            ...(folder === null ? {} : { folder }),
            ...(given.grantReach === null ? {} : { folder_reach: given.grantReach }),
            ...(stalled.length === 0 ? {} : { stalled: stalled.map((one) => one.label) }),
          },
          said + folderProblem + overflow,
        )
      }).then(sendAnswer),
  }
}

export function createCreateAgentTool(
  host: Pick<AgentToolHost, 'createAgentFor' | 'addressOf'>,
  by: Caller,
  me: string,
): AgentToolDefinition & { readonly name: ToolName } {
  const notCreated = (refusal: PublishedRefusal): AgentToolAnswer => {
    const reason = refusalSaid(refusal.reason)
    return answer({ ...refusal, reason }, reason)
  }
  return {
    name: 'create_agent',

    description:
      "Profiles are distinct, continuing roles, not one task, provider variant, or work slice. Before creating one, check list_profiles. If an existing profile fits, reuse it with give_work. A one-off probe or work slice belongs with an existing profile. Create a profile only for distinct recurring expertise no existing profile covers. This is guidance, not a guarantee. Bring a new agent into existence with a name and optionally its standing rules. A normal agent's conversations are started by give_work. A service's one shared conversation is recorded here on the connection and model you name. This call starts no provider and sends no work. Give the job in a task with give_work, naming the connection and model of each new conversation: an agent keeps no default model. Rules are what this agent is in every conversation it runs. If the person asked for a name, pass it as display_name; otherwise this app picks one and tells you which. Returns the agent that now exists, or a refusal naming what prevented creation.",
    /** The satisfies below keeps these inputs and CreateAgentArguments the same set. */
    handlerOwnsMissingInput: true,
    input: {
      profile_slug: z
        .string()
        .describe(
          `The name the agent will be known by — ${PATH_SEGMENT_RULE}. It is compared without ` +
            'case, and a name that is already an agent is refused rather than reused. It is the ' +
            'same value give_work takes as profile.',
        ),
      provider: documentedToolEnum(
        TOOL_INPUT_ENUMS['create_agent:provider'],
        'The provider for a normal agent. A service uses the provider of its named connection.',
        'For a normal agent, omit it to take yours.',
      ).optional(),
      rules: z
        .string()
        .describe(
          'The standing rules this agent works under — the text it is given at the start of every conversation it runs, for as long as they stand. ' +
            `At most ${String(OWN_INSTRUCTIONS_CHARS)} characters. ` +
            'This is what the agent IS, not the job you are about to give it: a job goes in a piece of work you give it with give_work. ' +
            'You write these here, as you create it. After that, you — from any conversation of your profile — and the person can change them; others can propose changes. ' +
            'Leave it out if you have none; an agent created without rules is the ordinary case and works exactly as it always has.',
        )
        .optional(),
      display_name: z
        .string()
        .describe('The human name the person asked for. Leave it out and this app picks one.')
        .optional(),
      kind: documentedToolEnum(
        TOOL_INPUT_ENUMS['create_agent:kind'],
        'What kind of agent it is, set when it is made. Leave it out for normal.',
      ).optional(),
      connectionId: z
        .string()
        .optional()
        .describe('Required for a service. Name its connection by ID.'),
      model: z.string().optional().describe('Required for a service. Name its model.'),
      effort: z.string().optional().describe('Optional effort for the service’s model.'),
    } satisfies Readonly<Record<keyof CreateAgentArguments, z.ZodType>>,
    call: async (args) => {
      // Collect every problem, so one refusal names them all.
      const problems: string[] = []
      const slug = args[CREATE_SLUG_ARGUMENT]
      if (typeof slug !== 'string' || !isPathSegment(slug)) {
        problems.push(`${CREATE_SLUG_ARGUMENT} is required and must be ${PATH_SEGMENT_RULE}`)
      }
      const provider = args[CREATE_PROVIDER_ARGUMENT]
      if (provider !== undefined && !OFFERED_PROVIDERS.some((one) => one === provider)) {
        problems.push(
          `${CREATE_PROVIDER_ARGUMENT} must be one of ${OFFERED_PROVIDERS.join(', ')}, or left out`,
        )
      }
      const rules = args[CREATE_RULES_ARGUMENT]
      if (
        rules !== undefined &&
        (typeof rules !== 'string' || rules.length > OWN_INSTRUCTIONS_CHARS)
      ) {
        problems.push(
          `${CREATE_RULES_ARGUMENT} must be a string of at most ${String(OWN_INSTRUCTIONS_CHARS)} characters, or left out`,
        )
      }
      // The same rule renaming has: one schema, so what a rename allows holds here too.
      const displayName = args[CREATE_DISPLAY_NAME_ARGUMENT]
      const nameChecked = displayName === undefined ? null : agentDisplayName.safeParse(displayName)
      if (nameChecked !== null && !nameChecked.success) {
        problems.push(
          `${CREATE_DISPLAY_NAME_ARGUMENT} must be a string of at most ${String(AGENT_DISPLAY_NAME_CHARS)} characters, or left out`,
        )
      }
      const chosenName = nameChecked?.success === true ? nameChecked.data.trim() : ''
      const kind = args[CREATE_KIND_ARGUMENT]
      if (kind !== undefined && kind !== 'normal' && kind !== 'service') {
        problems.push(`${CREATE_KIND_ARGUMENT} must be one of normal, service, or left out`)
      }
      const { connectionId, model, effort } = args
      for (const [field, value] of Object.entries({ connectionId, model, effort })) {
        if (value !== undefined && (kind !== 'service' || typeof value !== 'string')) {
          problems.push(`${field} takes a string for a service only`)
        }
      }
      if (problems.length > 0) {
        return notCreated(refuseTool('malformed-request', { problems }))
      }
      const said: NewAgent = {
        slug: slug as string,
        // Null when none was asked for: this app then picks one.
        displayName: chosenName === '' ? null : chosenName,
        provider: provider === undefined ? null : (provider as Provider),
        ...(kind === 'service' ? { asAService: true as const } : {}),
        ...(typeof connectionId === 'string' ? { connectionId } : {}),
        ...(typeof model === 'string' ? { model } : {}),
        ...(typeof effort === 'string' ? { effort } : {}),
      }
      const outcome = await host
        .createAgentFor(me, said, by, rules === undefined ? null : (rules as string))
        .catch((error: unknown) => {
          if (!(error instanceof ProviderConnectionUnavailable)) throw error
          return {
            ok: false as const,
            rail: 'malformed-request' as const,
            detail: { problems: [error.message] },
          }
        })
      if (!outcome.ok) {
        return notCreated(
          'refusal' in outcome
            ? carryRailRefusal(outcome.refusal)
            : refuseTool(outcome.rail, outcome.detail),
        )
      }
      const conversation =
        outcome.serviceConversation === undefined
          ? undefined
          : host.addressOf(outcome.serviceConversation)
      const named = outcome.identity.displayName
      // rules is always present, read off the outcome, not the argument.
      const wrote = outcome.rules
      return answer(
        {
          outcome: 'ok',
          agent: outcome.identity.slug,
          identity: outcome.identity.id,
          ...(named === null ? {} : { display_name: named }),
          rules: wrote === null ? 'none-given' : 'written',
          ...(conversation === undefined ? {} : { conversation }),
        },
        `${named === null ? CREATED_UNDER_ITS_PROFILE_NAME : chosenName === '' ? createdAndNamed(named) : createdWithTheName(named)}${conversation === undefined ? '' : ` Its shared conversation is recorded at ${conversation}.`} It is not running and has been sent nothing.${wrote === null ? '' : ` ${ITS_RULES_ARE_SAVED}`}`,
      )
    },
  }
}
