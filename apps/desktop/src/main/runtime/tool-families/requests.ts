import { AGENT_TOOL_SERVER, type ToolName } from './catalog'
import { type AgentToolAnswer, type AgentToolDefinition } from '@brobot2/runtime'
import { type AgentToolHost } from './host'
import { type Caller } from '../conversation-caller'
import { HELD_FORMS_WITH_EXTENSIONS_SAID } from '../../../shared/documents'
import { externalMcpNameRefusal, externalMcpUrlRefusal } from '../../../shared/external-mcp'
import { MCP_SERVER_URL_CHARS } from '../../../shared/mcp-server-requests'
import { PATH_SEGMENT_SHAPE_RULE } from '../../../shared/profile-name'
import { REPLY_SUMMARY_LIMIT } from '../../../shared/reply-summary-limit'
import { type ToolRefusal, refuseTool } from './refusals'
import { answer, refusalAnswer, refusedAsk, sendAnswer } from './answers'
import { z } from 'zod'

/** Every argument `request_mcp_server` advertises, as a type its advertisement satisfies. */
interface RequestMcpServerArguments {
  /** The server's name, which its tools are published under. */
  readonly name: string
  /** The server's HTTP or HTTPS address. */
  readonly url: string
  /** What the agent says the server can read and do. A claim the person reads. */
  readonly reaches: string
  /** The caller's own piece of work this is for. */
  readonly piece?: string
}

/**
 * A `request_mcp_server` refusal said with the name and numbers it met, or `null` for the rail's
 * general sentence.
 */
function aServerRequestRefusal(
  rail: ToolRefusal,
  detail: Readonly<Record<string, unknown>>,
): string | null {
  const name = typeof detail.name === 'string' ? detail.name : null
  switch (rail) {
    case 'server-already-registered': {
      if (name === null) return null
      const already =
        typeof detail.address === 'string'
          ? `the server at ${detail.address} is already registered, as “${name}”`
          : `a server called “${name}” is already registered`
      return `${already}, so nothing was asked.`
    }
    default:
      return null
  }
}

export function createRequestMcpServerTool(
  host: Pick<AgentToolHost, 'requestMcpServer'>,
  me: string,
  guarded: (run: () => Promise<AgentToolAnswer>) => Promise<AgentToolAnswer>,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'request_mcp_server',
    description:
      'Ask the person to register an outside MCP server, so every profile can use its tools. Give its name, its exact address, and what it can read and do. This registers nothing and contacts nothing: the request waits under Waiting on you until the person approves or refuses it, and they may not be looking now. When they decide, this conversation is told. If they approve, this conversation is reopened once it is idle, so the server’s tools reach you; not while it runs work in the background or is planning, which a reopen would end. Returns what happened, or a refusal naming the rule that stopped it.',
    /**
     * Any agent may ask, with no grant: what guards the registry is the person's press, behind
     * `requireAPerson` on the window's decide command, which no toolset carries.
     */
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: {
      name: z
        .string()
        .describe(
          `A short name for the server, which its tools are published under: ${PATH_SEGMENT_SHAPE_RULE}, never two underscores together, and not ${AGENT_TOOL_SERVER}.`,
        ),
      url: z
        .string()
        .describe(
          'The server’s full HTTP or HTTPS address, for example https://notes.example/mcp.',
        ),
      reaches: z
        .string()
        .describe(
          `What this server can read and do, in your own words, at most ${REPLY_SUMMARY_LIMIT.toLocaleString('en-US')} characters. The person reads this before deciding.`,
        ),
      piece: z
        .string()
        .optional()
        .describe('Optional: the label of your piece of work this is for.'),
    } satisfies Readonly<Record<keyof RequestMcpServerArguments, z.ZodType>>,
    call: (args) =>
      guarded(async () => {
        const problems: string[] = []
        const { name, url, reaches, piece } = args
        if (typeof name !== 'string') {
          problems.push('name is required: a short name for the server')
        } else {
          const bad = externalMcpNameRefusal(name, AGENT_TOOL_SERVER)
          if (bad !== null) problems.push(bad)
        }
        if (typeof url !== 'string') {
          problems.push('url is required: the server’s full address')
        } else if (url.length > MCP_SERVER_URL_CHARS) {
          problems.push(`url must be at most ${String(MCP_SERVER_URL_CHARS)} characters`)
        } else {
          const bad = externalMcpUrlRefusal(url)
          if (bad !== null) problems.push(bad)
        }
        if (
          typeof reaches !== 'string' ||
          reaches.trim().length === 0 ||
          reaches.length > REPLY_SUMMARY_LIMIT
        ) {
          problems.push(
            `reaches is required: what the server can read and do, at most ${String(REPLY_SUMMARY_LIMIT)} characters`,
          )
        }
        if (piece !== undefined && (typeof piece !== 'string' || piece.length === 0)) {
          problems.push('piece must name a piece of work you hold, or be left out')
        }
        if (problems.length > 0) {
          return refusalAnswer(refuseTool('malformed-request', { problems }))
        }
        const asked = host.requestMcpServer(me, {
          name: name as string,
          url: url as string,
          reaches: (reaches as string).trim(),
          piece: typeof piece === 'string' ? piece : null,
        })
        if (!asked.ok) {
          const refused = refuseTool(asked.rail, asked.detail)
          const reason = aServerRequestRefusal(asked.rail, asked.detail)
          return refusalAnswer(reason === null ? refused : { ...refused, reason })
        }
        return answer(
          { outcome: 'ok', request: asked.requestId },
          `Put in front of the person as request ${asked.requestId}. Nothing is registered unless they approve it, and they may not be looking now. Carry on with what you can; you will be told when they decide.`,
        )
      }),
  }
}

export function createRequestActionTool(
  host: Pick<AgentToolHost, 'requestAnAction'>,
  by: Caller,
  guarded: (run: () => Promise<AgentToolAnswer>) => Promise<AgentToolAnswer>,
): AgentToolDefinition & { readonly name: ToolName } {
  return {
    name: 'request_action',
    description:
      'Ask the person to do something only they can do — a click, a check, a sign-in, a file to look at — as a to-do under Waiting on you, about a piece you hold. Say what to do, and hand them files with resources. Name the piece, or leave it out to use your conversation’s own work. This does not wait: the person answers Done or Can’t do it, with a note if they like, and the answer reaches you as a message. To mark the piece as waiting on it, call update_work with on: {person: "<the question id this returns>"}. A request in your reply is not a to-do, and shows nowhere. Only the person answers questions and actions addressed to them. If you asked and no longer need it, withdraw your request; withdrawal does not answer it. Use withdraw_question with the request id.',
    /** It writes a request and hands nobody work: only the person's answer reaches the caller. */
    beyondItsRails: 'nothing-its-rails-do-not-cover',
    input: {
      piece: z
        .string()
        .optional()
        .describe(
          'Which piece the to-do is for, by its label (W1.2) or id. Leave it out to use your conversation’s own work.',
        ),
      action: z
        .string()
        .describe(
          `What the person should do, in plain words. Anything over 2,000 characters arrives as a file the reader is pointed to. It shows under Waiting on you with Markdown: **bold**, lists, \`code\` for ids and paths, and links to files.`,
        ),
      resources: z
        .array(z.string())
        .optional()
        .describe(
          `Files to hand the person — ${HELD_FORMS_WITH_EXTENSIONS_SAID} — anywhere; a relative path is read from your own working directory. Each is kept for the piece.`,
        ),
    },
    call: (args) =>
      guarded(async () => {
        const piece = args['piece']
        const action = args['action']
        const paths = args['resources']
        const problems: string[] = []
        if (piece !== undefined && (typeof piece !== 'string' || piece.length === 0)) {
          problems.push("piece must be a piece's label or id, or left out")
        }
        const said = typeof action === 'string' ? action.trim() : ''
        if (said === '') problems.push('action must say what to do')
        if (
          paths !== undefined &&
          (!Array.isArray(paths) ||
            !paths.every((one) => typeof one === 'string' && one.length > 0))
        ) {
          problems.push('resources must be a list of paths, or absent')
        }
        if (problems.length > 0) {
          return refusalAnswer(refuseTool('malformed-request', { problems }))
        }
        const asked = await host.requestAnAction(
          {
            piece: typeof piece === 'string' ? piece : null,
            action: said,
            files: Array.isArray(paths) ? (paths as string[]) : [],
          },
          by,
        )
        if (!asked.ok) return refusedAsk(asked)
        return answer(
          { outcome: 'ok', question: asked.question, attachments: asked.attachments },
          `The to-do is under Waiting on you as ${asked.question}. The person answers Done or Can’t do it, and the answer reaches you as a message; they may not be looking now. Carry on from here.` +
            asked.overflowSaid,
        )
      }).then(sendAnswer),
  }
}
