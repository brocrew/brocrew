import { stat } from 'node:fs/promises'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { argsValidator } from '../../shared/argument-validation.js'
import type { CallReceipts } from '../../shared/call-receipts.js'
import { callerAgent, type CallerAgent } from '../../shared/conversation-messages.js'
import { progressReporter, type ProgressExtra } from '../../shared/progress.js'
import { numberArgError, stringArgError } from '../../shared/scalar-arguments.js'
import { stringProperty } from '../../shared/schema-property.js'
import {
  dispatchTool,
  fileFieldsMeta,
  toolServerCore,
  type ToolDefinition,
} from '../../shared/tool-dispatch.js'
import { SpeechError } from './elevenlabs.js'
import { SPEED, type speechService } from './speech.js'
import type { voiceStore } from './state.js'

type Speech = ReturnType<typeof speechService>
const schema = (
  field: string,
  description: string,
  required = true,
): ToolDefinition['inputSchema'] => ({
  type: 'object',
  properties: { [field]: stringProperty({ type: 'string', description, minLength: 1 }, false) },
  required: required ? [field] : [],
  additionalProperties: false,
})
const validate = argsValidator((key, property, value) =>
  (property as { type?: string }).type === 'number'
    ? numberArgError(key, property as { type: 'number'; minimum: number; maximum: number }, value)
    : stringArgError(key, { minLength: 1 }, value),
)
const content = (text: string, isError?: true) => ({
  content: [{ type: 'text' as const, text }],
  isError,
})

/** BroCrew gives up on a call that says nothing for a minute; a message may wait longer than that. */
const PROGRESS_MS = 15_000
async function saying<T>(report: () => void, every: number, work: () => Promise<T>) {
  const timer = setInterval(report, every)
  try {
    return await work()
  } finally {
    clearInterval(timer)
  }
}

export function createToolServer(
  version: string,
  speech: Speech,
  store: ReturnType<typeof voiceStore>,
  receipts: CallReceipts,
  progressMs = PROGRESS_MS,
) {
  const tools = [
    {
      definition: {
        name: 'list_voices',
        description:
          'List ElevenLabs voices with their labels (for example gender, accent, age), description and how many agents use each (others leaves out you). Pick a voice that fits you; one no agent uses comes first.',
        inputSchema: schema('search', 'A word to search for.', false),
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.list(agent, args.search as string | undefined, signal),
    },
    {
      definition: {
        name: 'choose_voice',
        description:
          'Choose an ElevenLabs voice and, if you like, your speaking speed, to use in every conversation. A voice no agent uses comes first; when none is left you may share one of the least used.',
        inputSchema: {
          ...schema('voice_id', 'The exact ID from list_voices.'),
          properties: {
            voice_id: stringProperty(
              { type: 'string', description: 'The exact ID from list_voices.', minLength: 1 },
              false,
            ),
            speed: {
              type: 'number',
              description: `Your speaking speed, from ${SPEED.min} to ${SPEED.max}; 1 is normal.`,
              minimum: SPEED.min,
              maximum: SPEED.max,
            },
          },
        },
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.choose(agent, args.voice_id as string, args.speed as number | undefined, signal),
    },
    {
      definition: {
        name: 'speak',
        description:
          'Make speech with your chosen ElevenLabs voice and play it on the person’s computer. Messages play one at a time, and the call lasts as long as yours takes to sound, after any ahead of it: write what the person should read before you call. If you are told the call is still running, wait for it in one long wait, not many short ones. The answer comes when it has finished playing, or says why it did not, so do not call again to check or repeat it. If a call is cut off (the person stopped you, or BroCrew closed), nothing confirms that it was heard: say so and carry on without speaking it again unless asked. Say it was played only when the answer says so.',
        inputSchema: schema('text', 'The text to speak.'),
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.speak(agent, args.text as string, signal),
    },
    {
      definition: {
        name: 'transcribe',
        description:
          'Turn a voice message, sound file or video on this computer into text with ElevenLabs, in whatever language is spoken. Give the file’s full path, for example the one WhatsApp’s get_media answers with as "saved". The whole recording goes to ElevenLabs.',
        inputSchema: schema('file', 'The full path of the recording.'),
        ...fileFieldsMeta(['file']),
      },
      run: async (_agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) => {
        const path = args.file as string
        const found = await stat(path).catch(() => undefined)
        if (!found?.isFile()) throw new SpeechError(`There is no file at ${path}.`)
        return { text: await speech.transcribe({ path, bytes: found.size }, signal) }
      },
    },
  ]
  const core = toolServerCore(
    tools,
    receipts,
    (params, own, extra: ProgressExtra & { signal: AbortSignal }) =>
      dispatchTool(tools, params.name, params.arguments, async (tool, args) => {
        const caller = callerAgent(params._meta)
        if (!caller)
          return content(
            'The app did not identify the calling agent. Open the tool from an agent conversation on a compatible app.',
            true,
          )
        const agent = { ...caller, name: caller.name || caller.slug }
        try {
          store.remember(agent)
          const invalid = validate(tool.definition.inputSchema, args)
          if (invalid.length) return content(invalid.join('\n'), true)
          const result = await saying<unknown>(
            progressReporter(params, extra),
            progressMs,
            async () => tool.run(agent, args, own),
          )
          return content(JSON.stringify(result))
        } catch (error) {
          return content(
            error instanceof SpeechError
              ? [error.message, error.next].filter(Boolean).join(' ')
              : 'ElevenLabs speech is unavailable. Try again.',
            true,
          )
        }
      }),
  )
  const server = new Server({ name: 'elevenlabs', version }, { capabilities: core.capabilities })
  server.setRequestHandler(ListToolsRequestSchema, core.listTools)
  server.setRequestHandler(CallToolRequestSchema, core.callTool)
  return server
}
