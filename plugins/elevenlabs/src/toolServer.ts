import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { argsValidator } from '../../shared/argument-validation.js'
import {
  CALL_RECEIPT_CAPABILITY,
  withCallReceipt,
  type CallReceipts,
} from '../../shared/call-receipts.js'
import { callerAgent, type CallerAgent } from '../../shared/conversation-messages.js'
import { currentRequestSignal } from '../../shared/request-signal.js'
import { numberArgError, stringArgError } from '../../shared/scalar-arguments.js'
import { stringProperty } from '../../shared/schema-property.js'
import { dispatchTool, type ToolDefinition } from '../../shared/tool-dispatch.js'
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

export function createToolServer(
  version: string,
  speech: Speech,
  store: ReturnType<typeof voiceStore>,
  receipts: CallReceipts,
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
          'Make speech with your chosen ElevenLabs voice and play it on the person’s computer.',
        inputSchema: schema('text', 'The text to speak.'),
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.speak(agent, args.text as string, signal),
    },
  ]
  const server = new Server(
    { name: 'elevenlabs', version },
    { capabilities: { tools: {}, experimental: { [CALL_RECEIPT_CAPABILITY]: {} } } },
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(({ definition }) => definition),
  }))
  server.setRequestHandler(CallToolRequestSchema, ({ params }, { signal }) => {
    const gone = currentRequestSignal()
    return withCallReceipt(
      receipts,
      params,
      gone ? AbortSignal.any([signal, gone]) : signal,
      async (own) =>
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
            return content(JSON.stringify(await tool.run(agent, args, own)))
          } catch (error) {
            return content(
              error instanceof SpeechError
                ? error.message
                : 'ElevenLabs speech is unavailable. Try again.',
              true,
            )
          }
        }),
    )
  })
  return server
}
