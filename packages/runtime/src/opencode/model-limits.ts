import { isRecord, readField, readNumber, readString } from '../wire-values'
import type { OpencodeStart } from './start'

const ANSWERS_WITHIN_MS = 5_000
/** A large local model is read from disk; the first turn would wait for the same load. */
const LOADS_WITHIN_MS = 60_000

const NO_TOOLS = 'No tool support'

export interface ModelLimits {
  /** Why each model that cannot work here cannot; one the server says nothing about is left out. */
  readonly unusable: ReadonlyMap<string, string>
  /** The server answered Ollama's own model details. */
  readonly onOllama: boolean
}

/** Ollama's own routes, beside its `/v1`. A keyed endpoint is not a model server to ask. */
function ollamaAt(start: OpencodeStart): string | undefined {
  if (start.apiKey !== undefined || !start.baseUrl.endsWith('/v1')) return undefined
  return `${start.baseUrl.slice(0, -'/v1'.length)}/api`
}

/** What a route answers, or `undefined` when it does not. */
async function answered(url: string, within: number, signal?: AbortSignal, body?: object) {
  const until = AbortSignal.timeout(within)
  try {
    const response = await fetch(url, {
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
      signal: signal ? AbortSignal.any([signal, until]) : until,
    })
    return response.ok ? ((await response.json()) as unknown) : undefined
  } catch {
    return undefined
  }
}

/** Ask an Ollama server what each named model can do; anything it leaves unsaid is allowed. */
export async function unusableModels(
  start: OpencodeStart,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<ModelLimits> {
  let onOllama = false
  const ollama = ollamaAt(start)
  if (ollama === undefined) return { unusable: new Map(), onOllama }
  const lacksTools = async (model: string): Promise<boolean> => {
    const shown = await answered(`${ollama}/show`, ANSWERS_WITHIN_MS, signal, { model })
    const capabilities = isRecord(shown) ? shown['capabilities'] : undefined
    // A list of anything but names says nothing.
    if (!Array.isArray(capabilities) || !capabilities.every((one) => typeof one === 'string'))
      return false
    onOllama = true
    return !capabilities.includes('tools')
  }
  const judged = await Promise.all(ids.map(async (id) => [id, await lacksTools(id)] as const))
  const unusable = new Map(judged.filter(([, lacks]) => lacks).map(([id]) => [id, NO_TOOLS]))
  return { unusable, onOllama }
}

/**
 * The context each of an Ollama server's models runs with. Past it Ollama drops the oldest
 * messages and says nothing, so OpenCode has to know it. Only a loaded model's is reported, so
 * `asked` is loaded, which its first turn needs anyway. The others get what the server gave it, or
 * less where their own maximum or setting is less. A model whose context is not known is left out.
 */
export async function ollamaContexts(
  start: OpencodeStart,
  asked: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, number>> {
  const contexts = new Map<string, number>()
  const ollama = ollamaAt(start)
  if (ollama === undefined) return contexts
  await answered(`${ollama}/generate`, LOADS_WITHIN_MS, signal, { model: asked })
  const loaded = readField(await answered(`${ollama}/ps`, ANSWERS_WITHIN_MS, signal), 'models')
  const itself = (Array.isArray(loaded) ? loaded : []).find((one) =>
    [asked, `${asked}:latest`].includes(readString(one, 'name')),
  )
  const inForce = readNumber(itself, 'context_length')
  await Promise.all(
    ids.map(async (id) => {
      const shown = await answered(`${ollama}/show`, ANSWERS_WITHIN_MS, signal, { model: id })
      const info = Object.entries(readField(shown, 'model_info') ?? {}) as [string, unknown][]
      const most = Number(info.find(([name]) => name.endsWith('.context_length'))?.[1])
      const set = Number(/^num_ctx\s+(\d+)/m.exec(readString(shown, 'parameters'))?.[1])
      // Its MLX engine reports a setting and does not keep to it.
      const mlx = readString(readField(shown, 'details'), 'runner') === 'mlx'
      const room = Math.min(...(mlx ? [most] : [inForce ?? NaN, set || Infinity, most || Infinity]))
      if (room > 0 && Number.isFinite(room)) contexts.set(id, room)
    }),
  )
  return contexts
}
