import type { ApiKeyCheck } from '../provider-auth-policy'
import { StartFailed, StartRefused } from '../runtime'
import {
  isRecord,
  readField,
  readNumber,
  readOptionalString,
  readStringArray,
} from '../wire-values'
import type { OpencodeStart } from './start'

const LIST_ANSWERS_WITHIN_MS = 30_000

export interface EndpointModel {
  readonly id: string
  /** The context the endpoint says the model has; most do not say. */
  readonly context?: number
  /** The effort levels the endpoint says the model takes; most do not say. */
  readonly efforts?: readonly string[]
  /** The one of them it uses when a request names none. */
  readonly defaultEffort?: string
}

export type EndpointListing =
  | { readonly models: readonly EndpointModel[] }
  | {
      /** `unreached`: nothing answered at its address. */
      readonly refused: Extract<ApiKeyCheck, { ok: false }> & { readonly unreached?: true }
      /** False when no usable answer came back, which is not the endpoint refusing. */
      readonly answered: boolean
      readonly cause?: unknown
    }

/** The levels are the values the endpoint takes as `reasoning_effort`. */
function effortsOf(entry: unknown): Pick<EndpointModel, 'efforts' | 'defaultEffort'> {
  const effort = readField(entry, 'effort')
  const efforts = readStringArray(effort, 'supported_levels')
  if (efforts === undefined) return {}
  const defaultEffort = readOptionalString(effort, 'default_level')
  return {
    efforts,
    ...(defaultEffort !== undefined && efforts.includes(defaultEffort) && { defaultEffort }),
  }
}

/**
 * The models the connection's endpoint serves, as it lists them, or why not. A connection check
 * and a start both read it here, so they agree on what works.
 */
export async function readEndpointModels(
  start: OpencodeStart,
  signal?: AbortSignal,
): Promise<EndpointListing> {
  const url = `${start.baseUrl}/models`
  const within = AbortSignal.timeout(LIST_ANSWERS_WITHIN_MS)
  const { host } = new URL(url)
  const refused = (reason: string, more?: { rejected: true }): EndpointListing => ({
    refused: { ok: false, reason, ...more },
    answered: true,
  })
  const unusable = (reason: string, cause?: unknown): EndpointListing => ({
    refused: { ok: false, reason },
    answered: false,
    cause,
  })
  let response: Response
  try {
    response = await fetch(url, {
      ...(start.apiKey && { headers: { authorization: `Bearer ${start.apiKey}` } }),
      signal: signal ? AbortSignal.any([signal, within]) : within,
    })
  } catch (cause) {
    return {
      refused: { ok: false, reason: `Couldn't reach ${host}.`, unreached: true },
      answered: false,
      cause,
    }
  }
  const { status } = response
  if ((status === 401 || status === 403) && !start.apiKey)
    return refused('This endpoint requires a key.')
  if (status === 401) return refused(`${host} did not accept this key.`, { rejected: true })
  // A key limited to other requests answers so, and may still run agents.
  if (status === 403) return refused(`${host} refused this key. Check its permissions.`)
  if (!response.ok) return refused(`${host} answered ${String(status)}.`)
  let body: unknown
  try {
    body = await response.json()
  } catch (cause) {
    return unusable('Check the model URL.', cause)
  }
  if (!isRecord(body) || !Array.isArray(body['data'])) return unusable('Check the model URL.')
  const models = body['data'].flatMap((entry) => {
    const id = readOptionalString(entry, 'id')
    if (id === undefined) return []
    // The names compatible servers use for it.
    const context =
      readNumber(entry, 'context_length') ??
      readNumber(entry, 'context_window') ??
      readNumber(entry, 'max_model_len')
    return [{ id, ...(context !== undefined && context > 0 && { context }), ...effortsOf(entry) }]
  })
  return models.length === 0 ? refused(`${host} lists no models.`) : { models }
}

/** What a start declares to OpenCode: exactly these, so a conversation reaches no other account. */
export async function endpointModels(
  start: OpencodeStart,
  signal?: AbortSignal,
): Promise<readonly EndpointModel[]> {
  const read = await readEndpointModels(start, signal)
  if ('models' in read) return read.models
  const { refused, answered, cause } = read
  if (!answered) throw new StartFailed(refused.reason, { cause })
  throw new StartRefused('opencode', 'for the model list', refused.reason, {
    cause: refused,
    isOurWords: true,
  })
}
