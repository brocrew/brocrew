import { z } from 'zod'
import type { AgentToolAnswer, AgentToolDefinition } from '@brobot2/runtime'
import {
  CHANGES,
  FOR_EVERYONE,
  OPENS_IN_WINDOW,
  PRESSES,
  SIDE_PANELS,
  type AskedOfWindow,
  type AsksWindow,
} from '../../../shared/asked-of-window'
import { DOCK_LABEL_COLOURS, DOCK_LABEL_MAX } from '../../../shared/dock-label'
import { WINDOW_PLACES } from '../../../shared/window-places'
import type { WhatThePersonCanEnd } from '../agent-records'
import { answer, refusalAnswer } from './answers'
import {
  CHANGES_INPUT,
  CONTROLS_INPUT,
  documentedToolEnum,
  OPENS_IN_WINDOW_INPUT,
  PRESSES_INPUT,
  PROVIDER_OF_INPUT,
  SETTINGS_INPUT,
  SIDE_PANELS_INPUT,
} from './catalog'
import { refuseTool } from './refusals'

const PAGES = Object.values(WINDOW_PLACES)
  .map(({ name }) => name)
  .join(', ')

const target = z.string().trim().min(1).max(4096)
const toOpen = z
  .object({ kind: z.enum(OPENS_IN_WINDOW), target, panel: z.enum(SIDE_PANELS).optional() })
  .refine(({ kind, panel }) => panel === undefined || kind === 'conversation', {
    path: ['panel'],
    message: 'only a conversation has one',
  })
const toAnswer = z
  .object({
    question: target,
    answer: z.string().trim().default(''),
    done: z.boolean().optional(),
  })
  .refine(({ answer: words, done }) => done !== undefined || words !== '', {
    path: ['answer'],
    message: 'say what the person answered, or done for a to-do',
  })

const toWrite = z
  .object({
    to: target,
    agent: z.string().trim().default(''),
    message: z.string().trim().min(1),
  })
  .refine(({ to, agent }) => (to === 'new') === (agent !== ''), {
    path: ['agent'],
    message: 'name the agent with to "new", and only then',
  })

const toPress = z
  .object({ press: z.enum(PRESSES), target, reason: z.string().trim().default('') })
  .refine(({ press, reason }) => reason === '' || press === 'cancel-scheduled', {
    path: ['reason'],
    message: 'only cancel-scheduled takes one',
  })

type Change = (typeof CHANGES)[number]
const TAKES_A_NAME = new Set<Change>(['create-workspace', 'rename-workspace', 'rename-connection'])
const SAYS_WHICH = new Set<Change>([
  'open-workspace',
  'add-server',
  'rename-connection',
  'remove-server',
  'update-plugin',
  'install-plugin',
  'set-up-plugin',
  'rename-agent',
  'set-agent-provider',
  'turn-skill-on',
  'turn-skill-off',
  'export-conversation',
  'export-provider-file',
  'import-conversation',
])
/** A name may be left out here. */
const MAY_TAKE_A_NAME = new Set<Change>(['add-server', 'rename-agent'])
const OF_A_PROVIDER = new Set<Change>([
  'add-server',
  'rename-connection',
  'remove-server',
  'add-key-connection',
  'set-agent-provider',
])

const toChange = z
  .object({
    change: z.enum(CHANGES),
    target: z.string().trim().max(4096).default(''),
    name: z.string().trim().default(''),
    provider: z.enum(PROVIDER_OF_INPUT.members).optional(),
  })
  .refine(({ change, target: what }) => !SAYS_WHICH.has(change) || what !== '', {
    path: ['target'],
    message: 'say which one it is about',
  })
  .refine(
    ({ change, name }) => MAY_TAKE_A_NAME.has(change) || TAKES_A_NAME.has(change) === (name !== ''),
    {
      path: ['name'],
      message: 'give the new name where something is made or renamed, and only then',
    },
  )
  .refine(({ change, provider }) => provider === undefined || OF_A_PROVIDER.has(change), {
    path: ['provider'],
    message: 'only servers, connections and set-agent-provider take one',
  })

const COLOURS = DOCK_LABEL_COLOURS.map(({ id }) => id)
const named = z.string().trim().default('')
const toControl = z
  .discriminatedUnion('do', [
    z.strictObject({ do: z.literal('model'), conversation: target, model: named, effort: named }),
    z.strictObject({ do: z.literal('plan-first'), conversation: target }),
    z.strictObject({ do: z.literal('take-back'), conversation: target, id: target }),
    z.strictObject({ do: z.literal('stop-background'), conversation: target, id: target }),
    z.strictObject({ do: z.enum(FOR_EVERYONE) }),
    z.discriminatedUnion('setting', [
      z.strictObject({
        do: z.literal('setting'),
        setting: z.enum(['attention', 'debug', 'dock-label']),
        to: z.enum(['on', 'off']),
      }),
      z.strictObject({
        do: z.literal('setting'),
        setting: z.literal('dock-label-name'),
        to: z.string().trim(),
      }),
      z.strictObject({
        do: z.literal('setting'),
        setting: z.literal('dock-label-colour'),
        to: z.enum(COLOURS),
      }),
    ]),
  ])
  .refine((said) => said.do !== 'model' || said.model !== '' || said.effort !== '', {
    path: ['model'],
    message: 'name a model, an effort or both',
  })

function theControl(said: z.output<typeof toControl>): AskedOfWindow {
  switch (said.do) {
    case 'model':
      return {
        kind: said.do,
        target: said.conversation,
        model: said.model,
        effort: said.effort,
      }
    case 'plan-first':
      return { kind: said.do, target: said.conversation }
    case 'take-back':
    case 'stop-background':
      return { kind: said.do, target: said.conversation, id: said.id }
    case 'setting':
      return { kind: said.do, target: said.setting, to: said.to }
    default:
      return { kind: said.do, target: '' }
  }
}

async function asksOf<Asked>(
  askWindow: AsksWindow,
  schema: z.ZodType<Asked>,
  args: Record<string, unknown>,
  asked: (said: Asked) => AskedOfWindow,
): Promise<AgentToolAnswer> {
  const said = schema.safeParse(args)
  if (!said.success)
    return refusalAnswer(
      refuseTool('malformed-request', {
        problems: said.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      }),
    )
  const { done, says } = await askWindow(asked(said.data))
  return answer({ outcome: done ? 'done' : 'not-done' }, says)
}

export function createOpenInWindowTool(
  askWindow: AsksWindow,
): AgentToolDefinition & { readonly name: 'open_in_window' } {
  return {
    name: 'open_in_window',
    description:
      'Open a conversation, an open question, a page, an agent or a file in the window of the person you are talking with. It only opens: it answers, sends and changes nothing. The answer says whether it is open. If it is not, tell them so; never say something is open before this has said it is.',
    input: {
      kind: documentedToolEnum(OPENS_IN_WINDOW_INPUT, 'What to open.'),
      target: z
        .string()
        .describe(
          `For a conversation, its address (W1.2), id or link. For a question, its id. For a page, its name: ${PAGES}. For an agent, the name list_profiles gives. For a file, its path from find_shown, or its id from find_files.`,
        ),
      panel: documentedToolEnum(
        SIDE_PANELS_INPUT,
        'For a conversation only, to show a part of its side panel with it.',
      ).optional(),
    },
    call: (args) =>
      asksOf(askWindow, toOpen, args, ({ kind, target: what, panel }) =>
        kind === 'conversation'
          ? { kind, target: what, ...(panel && { panel }) }
          : { kind, target: what },
      ),
  }
}

export function createAnswerForPersonTool(
  askWindow: AsksWindow,
): AgentToolDefinition & { readonly name: 'answer_for_person' } {
  return {
    name: 'answer_for_person',
    description:
      'Settle something an agent asked of the person, when they tell you to: give their own answer to a question, mark a to-do, or, where an agent offers to move their request, move it or leave it where it is. Pass on what they said, and nothing they did not say. It goes out at once as theirs, and an answer or a note is marked as sent by you. Tell them afterwards what you did. Approvals and choices such as Ask or Auto stay with them: this cannot give those.',
    input: {
      question: z.string().describe("The question's or the to-do's id."),
      answer: z
        .string()
        .optional()
        .describe(
          'What they answered; where the question offers choices, the words of one of them. For a to-do, a note, if they gave one.',
        ),
      done: z
        .boolean()
        .optional()
        .describe("For a to-do only: true for Done, false for Can't do it."),
    },
    call: (args) =>
      asksOf(askWindow, toAnswer, args, ({ question, answer: words, done }) =>
        done === undefined
          ? { kind: 'answer', target: question, words }
          : { kind: 'to-do', target: question, done, words },
      ),
  }
}

export function createWriteForPersonTool(
  askWindow: AsksWindow,
): AgentToolDefinition & { readonly name: 'write_for_person' } {
  return {
    name: 'write_for_person',
    description:
      'Write to an agent for the person you are talking with, when they tell you to: in a conversation, or in a new one with the agent they name. Write what they said, a yes included, and nothing they did not say. It goes out at once as their message, marked as sent by you. Tell them afterwards what you did; once the agent has answered, this app tells you what they said. For anything you ask or say yourself, use message_agent. Approval cards and choices such as Ask or Auto stay with them: this cannot settle those.',
    input: {
      to: z
        .string()
        .describe('A conversation, by its address (W1.2), id or link; or new, to start one.'),
      agent: z
        .string()
        .optional()
        .describe('With new only: the name of the agent to start it with.'),
      message: z.string().describe('What the person says to the agent.'),
    },
    call: (args) =>
      asksOf(askWindow, toWrite, args, ({ to, agent, message }) =>
        agent === ''
          ? { kind: 'write', target: to, words: message }
          : { kind: 'start', target: agent, words: message },
      ),
  }
}

export function createPressForPersonTool(
  askWindow: AsksWindow,
): AgentToolDefinition & { readonly name: 'press_for_person' } {
  return {
    name: 'press_for_person',
    description:
      'Do what the person you are talking with would otherwise press in the window themselves, when they tell you to. It is done at once, as their own press. Tell them afterwards what the answer says was done. If the answer says it is not known, read how things stand before you do it again. Approvals and choices such as Ask or Auto stay with them. For a conversation’s model, effort or planning, to take back a message that still waits, to stop something in the background, to pause or stop everyone, or to change something on the page General in Settings, use control_for_person. For workspaces, updates of BroCrew, servers, plugins, phone access, an agent’s name or usual provider, skills, export and import, use change_for_person.',
    input: {
      press: documentedToolEnum(PRESSES_INPUT, 'What to do.'),
      target: z
        .string()
        .describe(
          'For something scheduled, the whole id from list_schedules; one due time of a reminder has its time after @. For a conversation, its address (W1.2), id or link.',
        ),
      reason: z
        .string()
        .optional()
        .describe(
          'For cancel-scheduled only, and only if the person gave one: why. The agents concerned are told at once.',
        ),
    },
    call: (args) =>
      asksOf(askWindow, toPress, args, ({ press, target: what, reason }) => ({
        kind: press,
        target: what,
        words: reason,
      })),
  }
}

export function createChangeForPersonTool(
  askWindow: AsksWindow,
): AgentToolDefinition & { readonly name: 'change_for_person' } {
  return {
    name: 'change_for_person',
    description:
      'Open, make or rename a workspace, update BroCrew, add, rename or remove a server or connection, update, install or set up a plugin, turn phone access on or off, rename an agent or set its provider, turn a skill on or off, or export or import a conversation, for the person you are talking with, when they tell you to. It is done at once, as their own press. Tell them afterwards what the answer says was done. If the answer says it is not known, read how things stand before you do it again.',
    input: {
      change: documentedToolEnum(CHANGES_INPUT, 'What to do.'),
      target: z
        .string()
        .optional()
        .describe(
          'For open-workspace, its name, or its folder where several have that name. For rename-workspace, the name it has now, if they said it. For add-server, its SSH address, such as build-box or you@host. For rename-connection and remove-server, its name, or a server’s address. For a plugin, an agent or a skill, its name. For an export, the conversation’s address, id or link; for import-conversation, the file’s full path.',
        ),
      name: z
        .string()
        .optional()
        .describe(
          'The new name, for create-workspace and the renames only; for add-server, a name if they said one.',
        ),
      provider: documentedToolEnum(
        PROVIDER_OF_INPUT,
        'For servers and connections: whose agents it is for. For set-agent-provider: what the agent runs on. Ask them if it is not clear.',
      ).optional(),
    },
    call: (args) =>
      asksOf(askWindow, toChange, args, ({ change, target: what, name, provider }) => ({
        kind: change,
        target: what,
        name,
        provider: provider ?? '',
      })),
  }
}

export function createControlForPersonTool(
  askWindow: AsksWindow,
  theyCanEnd: (conversation: string) => WhatThePersonCanEnd,
): AgentToolDefinition & { readonly name: 'control_for_person' } {
  /** Why an id leads to nothing the person can end there. The window holds only some of it. */
  const notTheirs = (asked: AskedOfWindow): string | null => {
    if (
      asked.kind === 'take-back' &&
      !theyCanEnd(asked.target).waiting.some(({ id }) => id === asked.id)
    )
      return 'No message of theirs with that id waits there, so nothing was taken back.'
    if (
      asked.kind === 'stop-background' &&
      !theyCanEnd(asked.target).inTheBackground.some(({ id }) => id === asked.id)
    )
      return 'Nothing with that id runs there, so nothing was stopped.'
    return null
  }
  return {
    name: 'control_for_person',
    description:
      'Change how things run for the person you are talking with, when they tell you to, as the controls in the window do. It is done at once, as their own press. Tell them afterwards what the answer says was done. If the answer says it is not known, read how things stand before you do it again. Approvals, the go-ahead for a plan, and Ask or Auto stay with them.',
    input: {
      do: documentedToolEnum(CONTROLS_INPUT, 'What to do.'),
      conversation: z
        .string()
        .optional()
        .describe(
          'Which conversation: its address (W1.2), id or link. Leave it out for pause, resume and the stops, which are for everyone.',
        ),
      model: z
        .string()
        .optional()
        .describe(
          'For model only: the model’s name, if they named one. If it is not one the conversation can use, the answer lists those.',
        ),
      effort: z.string().optional().describe('For model only: the effort, if they named one.'),
      id: z
        .string()
        .optional()
        .describe('For take-back and stop-background only: the id from get_agent_status.'),
      setting: documentedToolEnum(SETTINGS_INPUT, 'For setting only: which one.').optional(),
      to: z
        .string()
        .optional()
        .describe(
          `For setting only: on or off. For dock-label-name, up to ${String(DOCK_LABEL_MAX)} letters and digits, or empty for the workspace’s own name. For dock-label-colour, one of: ${COLOURS.join(', ')}.`,
        ),
    },
    call: (args) =>
      asksOf(
        async (asked) => {
          const says = notTheirs(asked)
          return says === null ? askWindow(asked) : { done: false, says }
        },
        toControl,
        args,
        theControl,
      ),
  }
}

export function createWaitingForPersonTool(
  askWindow: AsksWindow,
): AgentToolDefinition & { readonly name: 'waiting_for_person' } {
  return {
    name: 'waiting_for_person',
    description:
      'Read everything that waits for the person you are talking with, in every conversation: questions, to-dos, approvals and work that stopped, the longest waiting first, as Waiting on you lists it. Each has the id that open_in_window and answer_for_person take. Read it before you say what waits, or that nothing does. list_questions is only for questions put to you.',
    input: {},
    call: (args) => asksOf(askWindow, z.object({}), args, () => ({ kind: 'waiting' })),
  }
}
