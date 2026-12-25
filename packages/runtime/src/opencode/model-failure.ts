import type { ErrorPresentation } from '../events-lifecycle'
import { readNumber, readString } from '../wire-values'

export const NO_ANSWER = 'The model gave no answer. Try again, or choose another model.'

export const CANT_USE_TOOLS = 'This model can’t use tools. Pick another model.'

const CANT_SEE = 'This model can’t see pictures. Pick another model.'

const NO_TOOLS_SAID = /does not support tools/i
/** A refused picture stays in the conversation, so every message fails until the model changes. */
const CANT_SEE_SAID =
  /not support (vision|images?)\b(?!\/| (size|format|type))|image input is not supported|variant [`'"]image_url|image_url is only supported|not a multimodal model/i
const TOO_SMALL_SAID =
  /exceeds the available context size|longer than the context length|exceeds the context length|maximum context length|context_length_exceeded|compaction request cannot be reduced/i
const NO_ANSWER_SAID = /response remained empty|gave no answer/i
const NOT_REACHED_SAID = /ECONNREFUSED|unable to connect|^(internal error: )?can't reach /i

/**
 * How a request failed that OpenCode tries again, or stopped trying: without an answer, or with an
 * error of the server's own. `undefined` for a refusal, which another try does not change.
 */
export function howItFailed(error: unknown) {
  // Before its status: an answer that broke off had begun with a good one.
  if (readString(error, 'type') === 'provider.transport') return {}
  const status = readNumber(error, 'status')
  if (status === 529 || (status === 503 && /overload/i.test(readString(error, 'message'))))
    return { overloaded: true as const }
  return status !== undefined && status >= 500 ? { failed: true as const } : undefined
}

/** Whether the server refused the model itself, as one that was removed. */
export const refusesTheModel = (said: string): boolean =>
  /\bmodel ['"`]?[^\s'"`]+['"`]? (not found|does not exist)/i.test(said)

/** What a person is told when the instructions and tools alone do not fit. */
export const tooLittleContext = (settingHelps: boolean): string =>
  settingHelps
    ? 'Too little context for BroCrew. In Ollama’s settings, raise Context length to 64,000 or more, or choose another model.'
    : 'Too little context for BroCrew. Choose another model.'

/** The plain line for a failure a person can do something about, in place of the server's. */
export function modelFailure(
  said: string,
  told: {
    /** The model runs on Ollama and can take what the line about its context asks for. */
    readonly settingHelps: boolean
    readonly ifUnreached: string
  },
): { presentation: ErrorPresentation } | undefined {
  let message: string
  if (NO_TOOLS_SAID.test(said)) message = CANT_USE_TOOLS
  else if (CANT_SEE_SAID.test(said)) message = CANT_SEE
  else if (TOO_SMALL_SAID.test(said)) message = tooLittleContext(told.settingHelps)
  else if (NO_ANSWER_SAID.test(said)) message = NO_ANSWER
  else if (NOT_REACHED_SAID.test(said)) message = told.ifUnreached
  else return undefined
  return { presentation: { message, level: 'error', repeat: 'same-message-once' } }
}
