import { isRecord } from '../wire-values'
import type { OpencodeStart } from './start'

const ANSWERS_WITHIN_MS = 5_000

export const NO_TOOLS = 'No tool support'

export interface ModelLimits {
  /** Why each model that cannot work here cannot; one the server says nothing about is left out. */
  readonly unusable: ReadonlyMap<string, string>
  /** The server answered Ollama's own model details. */
  readonly onOllama: boolean
}

/** Ask an Ollama server what each named model can do; anything it leaves unsaid is allowed. */
export async function unusableModels(
  start: OpencodeStart,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<ModelLimits> {
  let onOllama = false
  // Ollama's own routes sit beside its `/v1`. A keyed endpoint is not a model server to ask.
  if (start.apiKey !== undefined || !start.baseUrl.endsWith('/v1'))
    return { unusable: new Map(), onOllama }
  const show = `${start.baseUrl.slice(0, -'/v1'.length)}/api/show`
  const within = AbortSignal.timeout(ANSWERS_WITHIN_MS)
  const until = signal ? AbortSignal.any([signal, within]) : within
  const lacksTools = async (model: string): Promise<boolean> => {
    try {
      const response = await fetch(show, {
        method: 'POST',
        body: JSON.stringify({ model }),
        signal: until,
      })
      const shown: unknown = response.ok ? await response.json() : undefined
      const capabilities = isRecord(shown) ? shown['capabilities'] : undefined
      // A list of anything but names says nothing.
      if (!Array.isArray(capabilities) || !capabilities.every((one) => typeof one === 'string'))
        return false
      onOllama = true
      return !capabilities.includes('tools')
    } catch {
      return false
    }
  }
  const judged = await Promise.all(ids.map(async (id) => [id, await lacksTools(id)] as const))
  const unusable = new Map(judged.filter(([, lacks]) => lacks).map(([id]) => [id, NO_TOOLS]))
  return { unusable, onOllama }
}
