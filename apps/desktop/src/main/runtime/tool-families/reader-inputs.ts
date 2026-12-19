import { type AgentToolAnswer, agentToolHandlerInput } from '@brobot2/runtime'
import { ENDED_LISTED_AT_MOST, LIMIT_DESCRIBED } from './listings'
import { MADE_FILES_LISTED } from '../../../shared/documents'
import { TOOL_INPUT_ENUMS, documentedToolEnum } from './catalog'
import { TURNS_BACK_DEFAULT, TURNS_BACK_MAX } from '../../../shared/last-exchange'
import { refusalAnswer } from './answers'
import { refuseTool } from './refusals'
import { workRequestRefused } from '../spawn-rails'
import { z } from 'zod'

// Reader schemas are created once per toolset, as are their handler diagnostics.

/** **D-037 · the most words one `find_files` search holds a file to.** */
export const MOST_WORDS_FOUND = 20

/** A reader tool's published input: each of its reader fields as the handler receives it. */
export function readerToolInput(fields: Readonly<Record<string, z.core.$ZodType>>) {
  return Object.fromEntries(
    Object.entries(fields).map(([field, schema]) => [field, agentToolHandlerInput(schema)]),
  )
}

export function readerFields() {
  const readerInputs = {
    list_agents: {
      archived: z
        .boolean()
        .optional()
        .describe(
          'true lists archived conversations instead, each with when it was archived and by whom.',
        ),
      profile: z
        .string()
        .trim()
        .min(1)
        .max(64)
        .optional()
        .describe('List only conversations of this profile slug.'),
      from: z.iso
        .date()
        .optional()
        .describe('Last active on or after this date (YYYY-MM-DD, UTC).'),
      to: z.iso.date().optional().describe('Last active on or before this date (YYYY-MM-DD, UTC).'),
      cursor: z
        .string()
        .max(2048)
        .optional()
        .describe('The next value returned by list_agents; keep the same filters.'),
    },
    get_agent_status: {
      agent: z
        .string()
        .describe('The conversation, by any of its task labels (W1.2) or its id from list_agents.'),
    },
    read_document: {
      resource: z
        .string()
        .describe(
          'The resource id — res_… — as a reply names it, list_tasks naming its piece, list_tasks with made, or find_files.',
        ),
    },
    list_tasks: {
      conversation: z
        .string()
        .optional()
        .describe(
          'A conversation, by any of its labels (W1.2) or its id: lists its tasks, newest first.',
        ),
      cursor: z
        .string()
        .max(2048)
        .optional()
        .describe(
          'Continue the task list for the same conversation and state with the next value.',
        ),
      piece: z
        .string()
        .optional()
        .describe(
          'One task, by its label (W1.2) or id: reads that task’s record, not its conversation’s.',
        ),
      more: documentedToolEnum(
        TOOL_INPUT_ENUMS['list_tasks:more'],
        'Which section to page.',
      ).optional(),
      after: z
        .string()
        .max(2048)
        .optional()
        .describe('Where to continue that list: the next value the last page gave.'),
      made: z
        .boolean()
        .optional()
        .describe(
          `true lists the files your profile’s conversations made, newest first — at most ${String(MADE_FILES_LISTED)} — each with the piece it was kept on and when. Refused with piece.`,
        ),
      state: documentedToolEnum(
        TOOL_INPUT_ENUMS['list_tasks:state'],
        'Which pieces of your board to list.',
        'Refused with piece or made.',
      ).optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(ENDED_LISTED_AT_MOST)
        .optional()
        .describe(`${LIMIT_DESCRIBED('pieces')} Refused with piece or made.`),
    },
    list_questions: {
      state: documentedToolEnum(
        TOOL_INPUT_ENUMS['list_questions:state'],
        'Which questions to list.',
      ).optional(),
      limit: z
        .number()
        .int()
        .min(1)
        .max(ENDED_LISTED_AT_MOST)
        .optional()
        .describe(LIMIT_DESCRIBED('questions')),
    },
    read_transcript: {
      agent: z
        .string()
        .describe('The conversation, by any of its task labels (W1.2) or its id from list_agents.'),
      turns_back: z
        .number()
        .optional()
        .describe(
          `How many of its turns to read, newest last: 1 to ${String(TURNS_BACK_MAX)}; ${String(TURNS_BACK_DEFAULT)} when left out.`,
        ),
      search: z
        .string()
        .optional()
        .describe(
          'Read instead the turns whose messages or answers contain these words (letters matched regardless of case).',
        ),
      from: z
        .string()
        .optional()
        .describe(
          "Only turns with a message written by 'a-person', by 'this-app' (its own notices), or by a conversation named by any of its labels or its id (its messages and the words this app carried for it).",
        ),
      since: z
        .string()
        .optional()
        .describe(
          'Only turns that began at or after this time: an ISO 8601 date (2026-11-25), or a date and time with its zone (2026-11-25T09:00:00Z).',
        ),
      until: z
        .string()
        .optional()
        .describe(
          'Only turns that began at or before this time: an ISO 8601 date (all of that day), or a date and time with its zone.',
        ),
      before: z
        .number()
        .optional()
        .describe('Only turns that began before this place, as an answer names it to read on.'),
      about: z
        .string()
        .optional()
        .describe('Only turns with a message sent about this task, by its task label (W1.2).'),
      kind: documentedToolEnum(
        TOOL_INPUT_ENUMS['read_transcript:kind'],
        'Read and search only one half of each turn.',
      ).optional(),
    },
    find_files: {
      where: documentedToolEnum(TOOL_INPUT_ENUMS['find_files:where'], 'Where to look.').optional(),
      words: z
        .string()
        .optional()
        .describe(
          `Words a file must hold, separated by spaces, at most ${String(MOST_WORDS_FOUND)}; case does not matter. Leave it out to list the files.`,
        ),
      older_than: z
        .string()
        .optional()
        .describe(
          'The older_than an earlier answer gave (res_…@n) to go on from: only files kept before it.',
        ),
    },
  } satisfies Record<string, z.ZodRawShape>

  const readerFieldRefusal = (
    name: keyof typeof readerInputs,
    args: Readonly<Record<string, unknown>>,
    valueProblems: readonly string[] = [],
  ): AgentToolAnswer | null => {
    const parsed = z.object(readerInputs[name]).strict().safeParse(args)
    const issues: z.core.$ZodIssue[] = (parsed.success ? [] : parsed.error.issues)
      .filter(
        (issue) =>
          issue.code === 'unrecognized_keys' ||
          (issue.code === 'invalid_type' &&
            ['string', 'boolean', 'number'].includes(issue.expected)),
      )
      .map((issue) => {
        if (issue.code !== 'invalid_type' || args[String(issue.path[0])] !== undefined) return issue
        const field = String(issue.path[0])
        const message =
          field === 'agent'
            ? 'required; name the conversation by any of its task labels (W1.2) or its id from list_agents'
            : field === 'resource'
              ? 'required; send the resource id (res_…)'
              : 'required; send text'
        return { code: 'custom', path: issue.path, message }
      })
    const remaining = valueProblems.filter(
      (problem) =>
        !issues.some((issue) => issue.path.length > 0 && problem.startsWith(String(issue.path[0]))),
    )
    if (issues.length === 0 && remaining.length === 0) return null
    const detail = workRequestRefused(issues, args, Object.keys(readerInputs[name]))
    return refusalAnswer(
      refuseTool(
        'malformed-request',
        remaining.length === 0 ? detail : { problems: [...detail.problems, ...remaining] },
      ),
    )
  }
  return { readerInputs, readerFieldRefusal }
}
