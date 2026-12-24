import { isRecord, readField, readNumber, readString } from '../wire-values'
import type { OpencodeStart } from './start'

const ANSWERS_WITHIN_MS = 5_000
/** How long a start waits for a local model to load; the first turn waits for the rest. */
export const MODEL_LOAD_WAIT_MS = 60_000
/** A load Ollama's caller leaves is dropped, so it is left to finish well past that wait. */
const LOAD_ENDS_WITHIN_MS = 600_000

const NO_TOOLS = 'No tool support'

export interface ModelLimits {
  /** Why each model that cannot work here cannot; one the server says nothing about is left out. */
  readonly unusable: ReadonlyMap<string, string>
  /** The models the server says take pictures. */
  readonly seeing: ReadonlySet<string>
  /** The server answered Ollama's own model details. */
  readonly onOllama: boolean
}

export interface ModelContext {
  readonly tokens: number
  /** The server says it runs the model on the engine that cuts a longer request to this. */
  readonly isKept: boolean
  /** The most Ollama's own setting can give the model. */
  readonly atMost: number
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
  const seeing = new Set<string>()
  if (ollama === undefined) return { unusable: new Map(), seeing, onOllama }
  const lacksTools = async (model: string): Promise<boolean> => {
    const shown = await answered(`${ollama}/show`, ANSWERS_WITHIN_MS, signal, { model })
    const capabilities = isRecord(shown) ? shown['capabilities'] : undefined
    // A list of anything but names says nothing.
    if (!Array.isArray(capabilities) || !capabilities.every((one) => typeof one === 'string'))
      return false
    onOllama = true
    if (capabilities.includes('vision')) seeing.add(model)
    return !capabilities.includes('tools')
  }
  const judged = await Promise.all(ids.map(async (id) => [id, await lacksTools(id)] as const))
  const unusable = new Map(judged.filter(([, lacks]) => lacks).map(([id]) => [id, NO_TOOLS]))
  return { unusable, seeing, onOllama }
}

/**
 * The context each of an Ollama server's models runs with. Past it Ollama drops the oldest
 * messages and says nothing, so OpenCode has to know it. Only a loaded model's is reported, so
 * `asked` is loaded, which its first turn needs anyway. A model whose context is not known, such
 * as one that would run with a server default nothing here shows, is left out.
 */
export async function ollamaContexts(
  start: OpencodeStart,
  asked: string,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, ModelContext>> {
  const contexts = new Map<string, ModelContext>()
  const ollama = ollamaAt(start)
  if (ollama === undefined) return contexts
  const limitsOf = async (model: string) => {
    const shown = await answered(`${ollama}/show`, ANSWERS_WITHIN_MS, signal, { model })
    const info = Object.entries(readField(shown, 'model_info') ?? {}) as [string, unknown][]
    return {
      most: Number(info.find(([name]) => name.endsWith('.context_length'))?.[1]),
      own: Number(/^num_ctx\s+(\d+)/m.exec(readString(shown, 'parameters'))?.[1]),
      // Its MLX engine reports a setting and does not keep to it.
      mlx: readString(readField(shown, 'details'), 'runner') === 'mlx',
    }
  }
  await loadedOrWaited(`${ollama}/generate`, asked, signal)
  const [running, itself, ...limits] = await Promise.all([
    runningModel(ollama, asked, signal),
    limitsOf(asked),
    ...ids.map(limitsOf),
  ])
  const inForce = readNumber(running, 'context_length') ?? NaN
  const isCut = readString(running, 'runner') === 'llamacpp'
  // A context of the asked model's own, or cut to its maximum, is not what another would get.
  const isServers = !itself.mlx && !(itself.own > 0) && inForce < itself.most
  for (const [at, id] of ids.entries()) {
    const { most, own, mlx } = limits[at]!
    const given = id === asked ? inForce : own > 0 ? own : isServers ? inForce : NaN
    const room = mlx ? most : Math.min(given, most > 0 ? most : Infinity)
    if (room > 0)
      contexts.set(id, {
        tokens: room,
        isKept: id === asked && isCut,
        // A size of the model's own stands above the setting, which is cut to its maximum.
        atMost: own > 0 ? own : most > 0 ? most : Infinity,
      })
  }
  return contexts
}

/** Wait for a model to load, and past the wait leave it loading for the first turn. */
async function loadedOrWaited(url: string, model: string, signal?: AbortSignal): Promise<void> {
  let waited: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    answered(url, LOAD_ENDS_WITHIN_MS, signal, { model }),
    new Promise((resolve) => (waited = setTimeout(resolve, MODEL_LOAD_WAIT_MS))),
  ])
  clearTimeout(waited)
}

/** What the server says of a loaded model. */
async function runningModel(ollama: string, model: string, signal?: AbortSignal) {
  const running = readField(await answered(`${ollama}/ps`, ANSWERS_WITHIN_MS, signal), 'models')
  return (Array.isArray(running) ? running : []).find((one) =>
    [model, `${model}:latest`].includes(readString(one, 'name')),
  ) as unknown
}
