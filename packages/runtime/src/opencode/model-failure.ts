import type { ErrorPresentation } from '../events-lifecycle'
import { notReached } from './models'

export const CANT_USE_TOOLS = 'This model can’t use tools. Pick another model.'

const NO_TOOLS_SAID = /does not support tools/i
const TOO_SMALL_SAID =
  /exceeds the available context size|longer than the context length|exceeds the context length|maximum context length|context_length_exceeded|compaction request cannot be reduced/i
const NOT_REACHED_SAID = /ECONNREFUSED|unable to connect/i

/** Whether the server refused the model itself, as one that was removed. */
export const refusesTheModel = (said: string): boolean =>
  /\bmodel ['"`]?[^\s'"`]+['"`]? (not found|does not exist)/i.test(said)

/** What a person is told when the instructions and tools alone do not fit. */
export const tooLittleContext = (onOllama: boolean): string =>
  onOllama
    ? 'Too little context for BroCrew. Raise Ollama’s context to 64,000+ or choose another model.'
    : 'Too little context for BroCrew. Choose another model.'

/** The plain line for a failure a person can do something about, in place of the server's. */
export function modelFailure(
  said: string,
  { onOllama, baseUrl }: { readonly onOllama: boolean; readonly baseUrl: string },
): { presentation: ErrorPresentation } | undefined {
  let message: string
  if (NO_TOOLS_SAID.test(said)) message = CANT_USE_TOOLS
  else if (TOO_SMALL_SAID.test(said)) message = tooLittleContext(onOllama)
  else if (NOT_REACHED_SAID.test(said)) message = notReached(baseUrl)
  else return undefined
  return { presentation: { message, level: 'error', repeat: 'same-message-once' } }
}
