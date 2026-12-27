import { z } from 'zod'
import type { AgentToolDefinition } from '@brobot2/runtime'
import { RESOURCE_TITLE_CHARS } from '../../resources/resource-title'
import { refuseResource } from '../../resources/resources'
import type { DocumentFound } from '../person-documents'
import { answer, refusalAnswer } from './answers'
import type { AgentToolHost } from './host'
import { refuseTool } from './refusals'

const malformed = (...problems: string[]) =>
  refusalAnswer(refuseTool('malformed-request', { problems }))

const problemsOf = (error: z.ZodError): string[] =>
  error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)

const added = z.object({
  path: z.string().trim().min(1),
  title: z.string().trim().min(1).max(RESOURCE_TITLE_CHARS).optional(),
})

export function createAddDocumentTool(
  host: Pick<AgentToolHost, 'personDocuments'>,
  me: string,
): AgentToolDefinition & { readonly name: 'add_document' } {
  return {
    name: 'add_document',
    description:
      "Put a saved file in the person's Files, only if they would want to open it again, such as a progress page. A one-off answer or evidence doesn't belong there: attach what a question or reply needs with resources. Look with find_documents first; if it is listed, edit that file instead. BroCrew makes no copy, so the person sees the file as it is now. Save it where it will last, preferably in the project's folder, never in a temporary folder. If it is deleted, moved or renamed, it leaves Files.",
    input: {
      path: z.string().describe('Path to the saved file on the machine where you are working.'),
      title: z
        .string()
        .optional()
        .describe(
          "A clear title for the person. Leave it out to use the document's own title or, if it has none, the file name.",
        ),
    },
    call: async (args) => {
      const asked = added.safeParse(args)
      if (!asked.success) return malformed(...problemsOf(asked.error))
      const { path, title } = asked.data
      const done = await host.personDocuments.add(me, path, title)
      if (done.did === 'not-added') {
        const refusal = { ...refuseResource('resource-unreadable', { path }), reason: done.why }
        return answer(refusal, `refused (${refusal.rail}): ${refusal.reason}`)
      }
      return answer(
        { outcome: 'ok', did: done.did, title: done.title },
        done.did === 'added'
          ? `Added to Files: ${done.title}.`
          : `Already in Files: ${done.title}. Edit that file.`,
      )
    },
  }
}

const machineOf = (elsewhere: string | null): string => elsewhere ?? "the person's computer"

const lineOf = ({ title, path, elsewhere }: DocumentFound): string =>
  elsewhere === undefined ? `${title} — ${path}` : `${title} — ${machineOf(elsewhere)}: ${path}`

export function createFindDocumentsTool(
  host: Pick<AgentToolHost, 'personDocuments'>,
  me: string,
): AgentToolDefinition & { readonly name: 'find_documents' } {
  return {
    name: 'find_documents',
    description:
      "Find documents in the person's Files across this workspace, including other agents'. Returns each title and path, and the machine if it is another one. Open and edit the file with your own file tools. read_document and find_files are only for files attached to work; never give read_document a path.",
    input: {
      words: z.string().optional().describe('Words in the title. Leave it out to list documents.'),
    },
    call: async (args) => {
      const asked = z.object({ words: z.string().optional() }).safeParse(args)
      if (!asked.success) return malformed(...problemsOf(asked.error))
      const found = await host.personDocuments.find(me, asked.data.words ?? '')
      return answer(
        {
          outcome: 'ok',
          documents: found.map(({ title, path, elsewhere }) => ({
            title,
            path,
            ...(elsewhere === undefined ? {} : { machine: machineOf(elsewhere) }),
          })),
        },
        found.length === 0 ? 'No documents found.' : found.map(lineOf).join('\n'),
      )
    },
  }
}
