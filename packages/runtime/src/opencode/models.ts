import { StartFailed, StartRefused } from '../runtime'
import { isRecord, readNumber, readOptionalString } from '../wire-values'
import type { OpencodeStart } from './start'

const LIST_ANSWERS_WITHIN_MS = 30_000

export interface EndpointModel {
  readonly id: string
  /** The context the endpoint says the model has; most do not say. */
  readonly context?: number
}

/**
 * The models the connection's endpoint serves, as it lists them. OpenCode is told exactly these,
 * so a conversation can reach no other account.
 */
export async function endpointModels(
  start: OpencodeStart,
  signal?: AbortSignal,
): Promise<EndpointModel[]> {
  const url = `${start.baseUrl.replace(/\/+$/, '')}/models`
  const within = AbortSignal.timeout(LIST_ANSWERS_WITHIN_MS)
  const refused = (words: string, cause?: unknown): StartRefused =>
    new StartRefused('opencode', 'for the model list', words, { cause })
  let response: Response
  let body: unknown
  try {
    response = await fetch(url, {
      ...(start.apiKey && { headers: { authorization: `Bearer ${start.apiKey}` } }),
      signal: signal ? AbortSignal.any([signal, within]) : within,
    })
    body = response.ok ? await response.json() : undefined
  } catch (cause) {
    throw new StartFailed(`No model list came back from ${url}`, { cause })
  }
  if (response.status === 401 || response.status === 403) throw refused('The key was refused.')
  if (!response.ok) throw refused(`${url} answered ${String(response.status)}.`)
  const listed = isRecord(body) && Array.isArray(body['data']) ? body['data'] : []
  const models = listed.flatMap((entry) => {
    const id = readOptionalString(entry, 'id')
    if (id === undefined) return []
    // The two names compatible servers use for it.
    const context = readNumber(entry, 'context_length') ?? readNumber(entry, 'max_model_len')
    return [{ id, ...(context !== undefined && context > 0 && { context }) }]
  })
  if (models.length === 0) throw refused(`${url} lists no models.`)
  return models
}
