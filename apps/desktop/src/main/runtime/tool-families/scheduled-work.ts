import { z } from 'zod'
import type { AgentToolDefinition } from '@brobot2/runtime'
import type { Caller } from '../conversation-caller'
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

export function createScheduleWorkTool(
  host: Pick<AgentToolHost, 'scheduleWork'>,
  by: Caller,
): AgentToolDefinition & { readonly name: 'schedule_work' } {
  return {
    name: 'schedule_work',
    description:
      'Schedule a reminder or work for the person, this conversation, or another conversation. ' +
      'BroCrew keeps it across a restart. Use at once, daily_at every day, or every_hours to repeat at an hourly interval. ' +
      'Upcoming items appear in each relevant conversation and under Scheduled.',
    beyondItsRails: 'nothing-its-rails-do-not-cover',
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
        return refusalAnswer(
          refuseTool('malformed-request', {
            problems: ['Supply exactly one of at, daily_at, or every_hours.'],
          }),
        )
      }
      const saved = host.scheduleWork(
        {
          ...item,
          at: at === undefined ? null : Date.parse(at),
          dailyAt: dailyAt ?? null,
          everyHours: everyHours ?? null,
        },
        by,
      )
      if ('reason' in saved) {
        return refusalAnswer(refuseTool('malformed-request', { problems: [saved.reason] }))
      }
      return answer(
        { outcome: 'ok', id: saved.id, dueAt: saved.dueAt },
        `Scheduled for ${new Date(saved.dueAt).toISOString()}.`,
      )
    },
  }
}
