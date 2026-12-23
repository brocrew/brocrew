import { readEndpointModels, type OpencodeStart } from '@brobot2/runtime/opencode'
import type { ApiKeyCheck } from '@brobot2/runtime/provider-module'
import type { ProviderConnection } from '@brobot2/shared'
import type { ConnectionKind } from '../kind'
import { KEY_CHECK_TIMEOUT_MS } from '../key-check'

function modelUrl(value: string): string {
  const url = URL.parse(value)
  if (
    url === null ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Enter an HTTP or HTTPS model URL.')
  return url.href.replace(/\/+$/, '')
}

const baseUrlField = { name: 'baseUrl', label: 'Model URL', secret: false } as const

function startOf(record?: ProviderConnection): OpencodeStart {
  if (record?.baseUrl === undefined) throw new Error('Enter a model URL.')
  return { baseUrl: record.baseUrl }
}

const OLLAMA_HERE = 'http://127.0.0.1:11434/v1'

export const opencodeLocal: ConnectionKind<OpencodeStart> = {
  id: 'opencode-local',
  provider: 'opencode',
  label: 'Ollama server',
  fields: [
    { ...baseUrlField, label: 'Ollama address', initial: OLLAMA_HERE, placeholder: OLLAMA_HERE },
  ],
  note: 'This computer or another; compatible servers work too.',
  help: { label: 'Set up Ollama', url: 'https://docs.ollama.com/integrations/opencode' },
  modelUrl,
  prepare: async ({ record }) => startOf(record),
}

export const opencodeApiKey: ConnectionKind<OpencodeStart> = {
  id: 'opencode-api-key',
  provider: 'opencode',
  label: 'API key endpoint',
  fields: [
    { ...baseUrlField, placeholder: 'https://models.example.com/v1' },
    { name: 'key', label: 'API key', secret: true, placeholder: 'Paste the API key' },
  ],
  modelUrl,
  async prepare({ record, secret }) {
    const start = startOf(record)
    const apiKey = await secret()
    if (apiKey === null) throw new Error('Save an API key for this connection.')
    return { ...start, apiKey }
  },
}

/** Check the selected model endpoint with a model listing, which spends no generation tokens. */
export async function checkOpencodeEndpoint(
  connection: ProviderConnection,
  key: string | null,
  signal?: AbortSignal,
): Promise<ApiKeyCheck & { readonly unreached?: true }> {
  const start = startOf(connection)
  const deadline = AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS)
  const read = await readEndpointModels(
    key === null ? start : { ...start, apiKey: key },
    signal === undefined ? deadline : AbortSignal.any([signal, deadline]),
  )
  return 'refused' in read ? read.refused : { ok: true }
}

const HERE = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** What to do about an Ollama server that doesn't answer. */
export function ollamaUnreachedSays({ baseUrl }: Pick<ProviderConnection, 'baseUrl'>): string {
  const at = URL.parse(baseUrl ?? '')
  return at === null || HERE.has(at.hostname)
    ? "Couldn't reach Ollama. Open it, then press Check again."
    : `Couldn't reach Ollama at ${at.host}. Check that it's running, then press Check again.`
}
