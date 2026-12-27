import { z } from 'zod'
import type { AgentToolAnswer, AgentToolDefinition } from '@brobot2/runtime'
import { clockTimeFrom } from '../../../shared/clock'
import { RESOURCE_TITLE_CHARS } from '../../resources/resource-title'
import { refuseResource } from '../../resources/resources'
import type { DocumentFound } from '../person-documents'
import { answer, refusalAnswer } from './answers'
import type { AgentToolHost } from './host'
import { refuseTool } from './refusals'

const malformed = (error: z.ZodError): AgentToolAnswer =>
  refusalAnswer(
    refuseTool('malformed-request', {
      problems: error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    }),
  )

/** Words for one line: a break or a run of spaces in them is one space. */
const oneLine = z
  .string()
  .transform((said) => said.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(RESOURCE_TITLE_CHARS))
  .transform((said) => said || undefined)
  .optional()

const toShow = z.object({
  target: z.string().trim().min(1),
  title: oneLine,
  about: oneLine,
  what_changed: oneLine,
})

export function createShowToPersonTool(
  host: Pick<AgentToolHost, 'personDocuments'>,
  me: string,
): AgentToolDefinition & { readonly name: 'show_to_person' } {
  return {
    name: 'show_to_person',
    description:
      "Show the person something they would want to open again: a file such as a progress page, a folder, an image, a program or a web address. The first time, it joins their Files; a web address shows only in the conversation. Show it again when something important changed, such as a finished step they are waiting for, or when they ask for it or where it is. Don't show it for small edits, even ones they asked for: Files opens it as it is now. Files for a question, including drafts or options to choose from, a one-off answer or evidence are not shown: attach those with resources. What you show needs no second copy with resources, unless another agent needs it. Before making a file for the person, look with find_shown and edit what is there, even another agent's. Save it where it will last, preferably in the project's folder, never in a temporary one. If it is deleted, moved or renamed, it leaves Files. The person starts a program themselves.",
    input: {
      target: z.string().describe('A path on the machine where you are working, or a web address.'),
      title: z
        .string()
        .optional()
        .describe(
          "For the first time; left out, the file's own title, its name or the web address is used. Later, leave it out: a new one renames it for everyone.",
        ),
      about: z
        .string()
        .optional()
        .describe(
          "One short line on what it's for, such as 'what's done and what's next'. Give it the first time; later only if it changed.",
        ),
      what_changed: z
        .string()
        .optional()
        .describe(
          "If something important changed: a few words for the person on what, such as 'Step 2 is done'. It then shows as Updated. Leave it out if they only asked for it.",
        ),
    },
    call: async (args) => {
      const asked = toShow.safeParse(args)
      if (!asked.success) return malformed(asked.error)
      const { target, title, about, what_changed: words } = asked.data
      const done = await host.personDocuments.show(me, target, { title, about, words })
      if (done.did === 'not-shown') {
        const refusal = { ...refuseResource('resource-unreadable'), reason: done.why }
        return answer(refusal, `refused (${refusal.rail}): ${refusal.reason}`)
      }
      return answer(
        { outcome: 'ok', first: done.did === 'added', title: done.title },
        done.did === 'added' ? `Shown and added to Files: ${done.title}.` : `Shown: ${done.title}.`,
      )
    },
  }
}

const placeOf = ({ path, elsewhere }: DocumentFound): string =>
  elsewhere === undefined ? path : `${elsewhere ?? "the person's computer"}: ${path}`

export function createFindShownTool(
  host: Pick<AgentToolHost, 'personDocuments' | 'whatToCallTheConversation' | 'nameByItsWork'>,
  me: string,
): AgentToolDefinition & { readonly name: 'find_shown' } {
  return {
    name: 'find_shown',
    description:
      'Find what agents have shown the person in this workspace, except web addresses. Returns each title with its path, and the machine if it is another one. Open and edit files with your own file tools. find_files is only for files attached to work.',
    input: {
      words: z
        .string()
        .optional()
        .describe(
          "Words in the title or in the line on what it's for. Leave it out to list everything.",
        ),
    },
    call: async (args) => {
      const asked = z.object({ words: z.string().optional() }).safeParse(args)
      if (!asked.success) return malformed(asked.error)
      const found = await host.personDocuments.find(me, asked.data.words ?? '')
      const now = Date.now()
      const lines = found.map((one) => {
        const what = [one.title, one.about, placeOf(one)].filter((part) => part !== null)
        if (one.shown === null) return what.join(' — ')
        const { by, at } = one.shown
        return `${what.join(' — ')} · shown by ${host.whatToCallTheConversation(by)} in ${host.nameByItsWork(by)}, ${clockTimeFrom(at, now)}`
      })
      return answer(
        {
          outcome: 'ok',
          shown: found.map((one) => ({
            title: one.title,
            ...(one.about === null ? {} : { about: one.about }),
            path: one.path,
            ...(one.elsewhere === undefined
              ? {}
              : { machine: one.elsewhere ?? "the person's computer" }),
          })),
        },
        lines.length === 0 ? 'Nothing found.' : lines.join('\n'),
      )
    },
  }
}
