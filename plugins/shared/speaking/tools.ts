import { argsValidator } from '../argument-validation.js'
import type { CallReceipts } from '../call-receipts.js'
import { callerAgent, type CallerAgent } from '../conversation-messages.js'
import { progressReporter, type ProgressExtra } from '../progress.js'
import { numberArgError, stringArgError } from '../scalar-arguments.js'
import { stringProperty } from '../schema-property.js'
import {
  dispatchTool,
  notesForTheApp,
  toolServerCore,
  type ToolDefinition,
} from '../tool-dispatch.js'
import type { agentVoices } from './agent-voices.js'
import { SpeechError } from './errors.js'
import type { speechService } from './speech.js'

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

/** What differs in the words agents read about the three tools. */
export interface ToolWords {
  /** Such as `an ElevenLabs voice` and `your chosen ElevenLabs voice`. */
  voice: string
  chosen: string
  listing: string
  /** Set when the voices can be searched. */
  search?: string
  speed?: { min: number; max: number }
  unavailable: string
  /** What each tool does, in the words a person reads when an agent has to ask. */
  wantsTo: Readonly<Record<string, string>>
}

/** The three tools agents speak with: list_voices, choose_voice and speak. */
export function speakingTools(
  words: ToolWords,
  speech: Speech,
  store: ReturnType<typeof agentVoices>,
  receipts: CallReceipts,
  progressMs = PROGRESS_MS,
) {
  const { speed } = words
  const tools = [
    {
      definition: {
        name: 'list_voices',
        description: `${words.listing} and how many agents use each (others leaves out you). Pick a voice that fits you; one no agent uses comes first.`,
        inputSchema: words.search
          ? schema('search', words.search, false)
          : { type: 'object' as const, properties: {}, additionalProperties: false },
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.list(agent, args.search as string | undefined, signal),
    },
    {
      definition: {
        name: 'choose_voice',
        description: `Choose ${words.voice}${speed ? ' and, if you like, your speaking speed,' : ''} to use in every conversation. A voice no agent uses comes first; when none is left you may share one of the least used.`,
        inputSchema: {
          ...schema('voice_id', 'The exact ID from list_voices.'),
          properties: {
            voice_id: stringProperty(
              { type: 'string', description: 'The exact ID from list_voices.', minLength: 1 },
              false,
            ),
            ...(speed && {
              speed: {
                type: 'number',
                description: `Your speaking speed, from ${speed.min} to ${speed.max}; 1 is normal.`,
                minimum: speed.min,
                maximum: speed.max,
              },
            }),
          },
        },
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.choose(agent, args.voice_id as string, args.speed as number | undefined, signal),
    },
    {
      definition: {
        name: 'speak',
        description: `Make speech with ${words.chosen} and play it on the person’s computer. Messages play one at a time, and the call lasts as long as yours takes to sound, after any ahead of it: write what the person should read before you call. If you are told the call is still running, wait for it in one long wait, not many short ones. The answer comes when it has finished playing, or says why it did not, so do not call again to check or repeat it. If a call is cut off (the person stopped you, or BroCrew closed), nothing confirms that it was heard: say so and carry on without speaking it again unless asked. Say it was played only when the answer says so.`,
        inputSchema: schema('text', 'The text to speak.'),
      },
      run: (agent: CallerAgent, args: Record<string, unknown>, signal: AbortSignal) =>
        speech.speak(agent, args.text as string, signal),
    },
  ].map((tool) => ({
    ...tool,
    definition: { ...tool.definition, ...notesForTheApp(words.wantsTo[tool.definition.name]) },
  }))
  return toolServerCore(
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
              : words.unavailable,
            true,
          )
        }
      }),
  )
}
