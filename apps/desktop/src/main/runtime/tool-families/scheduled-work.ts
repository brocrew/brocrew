import { z } from 'zod'
import type { AgentToolAnswer, AgentToolDefinition } from '@brobot2/runtime'
import type { Caller } from '../conversation-caller'
import type { ScheduledWorkRow } from '../../../shared/scheduled-work-contract'
import { scheduledRepeatWords } from '../../../shared/scheduled-work-words'
import { DAILY_TIME } from '../scheduled-work-time'
import { answer, refusalAnswer } from './answers'
import { documentedToolEnum, TOOL_INPUT_ENUMS } from './catalog'
import type { AgentToolHost } from './host'
import { refuseTool } from './refusals'

const input = {
  kind: documentedToolEnum(TOOL_INPUT_ENUMS['schedule_work:kind'], 'What is due.'),
  to: z
    .string()
    .describe('a-person, this-conversation, or the label or address of a conversation.'),
  title: z.string().describe('Short subject.'),
  text: z.string().describe('The reminder or the work to do.'),
  at: z
    .string()
    .optional()
    .describe('Future ISO date and time with an offset or Z. Supply at, daily_at, or every_hours.'),
  daily_at: z
    .string()
    .optional()
    .describe('A local time in 24-hour HH:MM, every day. Supply at, daily_at, or every_hours.'),
  every_hours: z
    .number()
    .optional()
    .describe('Repeat every N hours, starting N hours from now. Fractional hours are accepted.'),
}
const fields = z.object({
  ...input,
  kind: z.enum(['reminder', 'work']),
  to: z.string().trim().min(1),
  title: z.string().trim().min(1),
  text: z.string().trim().min(1),
  at: z.iso.datetime({ offset: true }).optional(),
  daily_at: z.string().regex(DAILY_TIME).optional(),
  every_hours: z.number().positive().optional(),
})

const NO_SUCH_SCHEDULE =
  'No upcoming schedule or due reminder of yours has that id. list_schedules shows yours.'
const ALREADY_DISMISSED = 'The person has already dismissed it.'
const NOT_AN_AGENT = 'Set the schedule from an agent conversation.'

const malformed = (...problems: string[]): AgentToolAnswer =>
  refusalAnswer(refuseTool('malformed-request', { problems }))

export function createScheduleWorkTool(
  host: Pick<AgentToolHost, 'schedulesOf'>,
  by: Caller,
): AgentToolDefinition & { readonly name: 'schedule_work' } {
  return {
    name: 'schedule_work',
    description:
      'Schedule a reminder or work for the person, this conversation, or another conversation. ' +
      'BroCrew keeps it across a restart. Use at once, daily_at every day, or every_hours to repeat at an hourly interval. ' +
      'Upcoming items appear in each relevant conversation and under Scheduled.',
    input,
    call: async (args) => {
      const parsed = fields.safeParse(args)
      if (!parsed.success) {
        return refusalAnswer(
          refuseTool('malformed-request', {
            problems: parsed.error.issues.map(
              (issue) => `${issue.path.join('.')}: ${issue.message}`,
            ),
          }),
        )
      }
      const { at, daily_at: dailyAt, every_hours: everyHours, ...item } = parsed.data
      if ([at, dailyAt, everyHours].filter((value) => value !== undefined).length !== 1) {
        return malformed('Supply exactly one of at, daily_at, or every_hours.')
      }
      const mine = host.schedulesOf(by)
      if (mine === null) return malformed(NOT_AN_AGENT)
      const saved = mine.create({
        ...item,
        at: at === undefined ? null : Date.parse(at),
        dailyAt: dailyAt ?? null,
        everyHours: everyHours ?? null,
      })
      if ('reason' in saved) return malformed(saved.reason)
      return answer(
        { outcome: 'ok', id: saved.id, dueAt: saved.dueAt },
        `Scheduled for ${new Date(saved.dueAt).toISOString()}.`,
      )
    },
  }
}

const earlierDueWords = (count: number): string =>
  count === 1
    ? '1 earlier due reminder is still with the person.'
    : `${String(count)} earlier due reminders are still with the person.`

const repeatsWords = (row: ScheduledWorkRow): string => scheduledRepeatWords(row) ?? 'once'

export function createListSchedulesTool(
  host: Pick<AgentToolHost, 'schedulesOf' | 'addressOf'>,
  by: Caller,
): AgentToolDefinition & { readonly name: 'list_schedules' } {
  return {
    name: 'list_schedules',
    description:
      "List your upcoming schedules with their ids, and your reminders that have come due and that the person hasn't dismissed. " +
      'To change an upcoming one, cancel_schedule it, then schedule_work again.',
    input: {},
    call: async () => {
      const mine = host.schedulesOf(by)
      if (mine === null) return malformed(NOT_AN_AGENT)
      const rows = mine.list()
      const due = mine.due()
      const to = (row: ScheduledWorkRow) =>
        row.to.kind === 'person' ? 'a-person' : host.addressOf(row.to.conversation)
      return answer(
        {
          outcome: 'ok',
          schedules: rows.map((row) => ({
            id: row.id,
            kind: row.kind,
            to: to(row),
            title: row.title,
            text: row.text,
            dueAt: row.nextDueAt,
            daily_at: row.dailyAt,
            every_hours: row.everyHours,
          })),
          ...(due.length === 0 ? {} : { due }),
        },
        rows.length === 0 && due.length === 0
          ? 'You have no upcoming schedules.'
          : [
              ...rows.map(
                (row) =>
                  `${row.id} · ${row.title} · to ${to(row)} · next ${new Date(row.nextDueAt!).toISOString()} · ${repeatsWords(row)}`,
              ),
              ...due.map(
                (one) =>
                  `${one.id} · ${one.title} · to a-person · due ${new Date(one.dueAt).toISOString()}, not dismissed`,
              ),
            ].join('\n'),
      )
    },
  }
}

export function createCancelScheduleTool(
  host: Pick<AgentToolHost, 'schedulesOf'>,
  by: Caller,
): AgentToolDefinition & { readonly name: 'cancel_schedule' } {
  return {
    name: 'cancel_schedule',
    description:
      'Cancel one of your upcoming schedules by id. A reminder that has come due stays with the person until they dismiss it. ' +
      'If it no longer holds, take it back with its whole id, including the part after @. If they may still need it, leave it.',
    input: {
      id: z
        .string()
        .describe(
          'The whole id from list_schedules. Without the part after @, a repeating reminder is cancelled for good.',
        ),
      reason: z.string().optional().describe('Why, told to whoever else it concerns.'),
    },
    call: async (args) => {
      const id = typeof args.id === 'string' ? args.id.trim() : ''
      if (id === '') return malformed('id: Name the schedule to cancel.')
      const mine = host.schedulesOf(by)
      if (mine === null) return malformed(NOT_AN_AGENT)
      const done = mine.cancel(id, typeof args.reason === 'string' ? args.reason : undefined)
      switch (done.outcome) {
        case 'none':
          return malformed(NO_SUCH_SCHEDULE)
        case 'already-dismissed':
          return answer({ outcome: 'ok', id }, ALREADY_DISMISSED)
        case 'taken-back':
          return answer(
            { outcome: 'ok', id },
            'Taken back: the person no longer sees it under Due.',
          )
        case 'cancelled':
          return answer(
            { outcome: 'ok', id },
            done.stillDue === 0
              ? 'Cancelled.'
              : `Cancelled. ${earlierDueWords(done.stillDue)} list_schedules shows ${done.stillDue === 1 ? 'it' : 'them'}.`,
          )
      }
    },
  }
}
