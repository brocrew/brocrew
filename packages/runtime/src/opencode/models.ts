import type { ApiKeyCheck } from '../provider-auth-policy'
import { StartRefused } from '../runtime'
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
  /** The endpoint says the model takes pictures; one it says nothing of is not known to. */
  readonly sees?: true
}

/** Nothing answered at the address, or what answered has no model at all. */
export type NoList = 'unreached' | 'empty'

export type EndpointListing =
  | { readonly models: readonly EndpointModel[] }
  | {
      readonly refused: Extract<ApiKeyCheck, { ok: false }> & { readonly why?: NoList }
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

/** The names compatible servers use for a model that takes pictures. */
const sees = (entry: unknown): boolean =>
  readField(entry, 'supports_image_in') === true ||
  [entry, readField(entry, 'architecture')].some((one) =>
    readStringArray(one, 'input_modalities')?.includes('image'),
  )

const HERE = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** What to do about an Ollama that isn't there, or has no model. */
export function ollamaSays(why: NoList, baseUrl: string, then: string): string {
  if (why === 'empty') return `Ollama has no models yet. Download one, then ${then}.`
  const { host, hostname } = new URL(baseUrl)
  return HERE.has(hostname)
    ? `Couldn't reach Ollama. Open it, then ${then}.`
    : `Couldn't reach Ollama at ${host}. Check that it's running, then ${then}.`
}

const SEND_AGAIN = 'send your message again'

/** The service a connection asks, as a person knows it. One that takes no key is an Ollama. */
export const serviceOf = ({ baseUrl, apiKey }: OpencodeStart): string =>
  apiKey === undefined ? 'Ollama' : new URL(baseUrl).host

/** What a conversation says when its model server isn't there. One that takes no key is an Ollama. */
export const unreachedSays = ({ baseUrl, apiKey }: OpencodeStart): string =>
  apiKey === undefined
    ? ollamaSays('unreached', baseUrl, SEND_AGAIN)
    : `Couldn't reach ${new URL(baseUrl).host}. Send your message again in a moment. ` +
      'If it still fails, check the address in Settings → Providers.'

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
  const refused = (
    reason: string,
    more?: { rejected: true } | { why: NoList },
  ): EndpointListing => ({
    refused: { ok: false, reason, ...more },
  })
  const unusable = (reason: string, cause?: unknown): EndpointListing => ({
    refused: { ok: false, reason },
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
      refused: { ok: false, reason: `Couldn't reach ${host}.`, why: 'unreached' },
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
  // An Ollama before 0.40.16 lists nothing as null.
  const listed = isRecord(body) ? (body['data'] === null ? [] : body['data']) : undefined
  if (!Array.isArray(listed)) return unusable('Check the model URL.')
  const models = listed.flatMap((entry) => {
    const id = readOptionalString(entry, 'id')
    if (id === undefined) return []
    // The names compatible servers use for it.
    const context =
      readNumber(entry, 'context_length') ??
      readNumber(entry, 'context_window') ??
      readNumber(entry, 'max_model_len')
    return [
      {
        id,
        ...(context !== undefined && context > 0 && { context }),
        ...effortsOf(entry),
        ...(sees(entry) && { sees: true as const }),
      },
    ]
  })
  return models.length === 0 ? refused(`${host} lists no models.`, { why: 'empty' }) : { models }
}

/** What a start declares to OpenCode: exactly these, so a conversation reaches no other account. */
export async function endpointModels(
  start: OpencodeStart,
  signal?: AbortSignal,
): Promise<readonly EndpointModel[]> {
  const read = await readEndpointModels(start, signal)
  if ('models' in read) return read.models
  const { refused, cause = refused } = read
  const said =
    refused.why === 'unreached'
      ? unreachedSays(start)
      : refused.why === 'empty' && start.apiKey === undefined
        ? ollamaSays('empty', start.baseUrl, SEND_AGAIN)
        : refused.reason
  throw new StartRefused('opencode', 'for the model list', said, {
    cause,
    isOurWords: true,
    // A check of a connection with a key looks at the key alone.
    byItsConnection: start.apiKey === undefined,
  })
}
