import type { OpencodeStart } from '@brobot2/runtime/opencode'
import type { ApiKeyCheck } from '@brobot2/runtime/provider-module'
import type { ProviderConnection } from '@brobot2/shared'
import type { ConnectionKind } from '../kind'
import { bodyOf, checkKeyModelList } from '../key-check'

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

export const opencodeLocal: ConnectionKind<OpencodeStart> = {
  id: 'opencode-local',
  provider: 'opencode',
  label: 'Local model server',
  fields: [{ ...baseUrlField, placeholder: 'http://localhost:11434/v1' }],
  modelUrl,
  prepare: async ({ record }) => startOf(record),
}

export const opencodeApiKey: ConnectionKind<OpencodeStart> = {
  id: 'opencode-api-key',
  provider: 'opencode',
  label: 'API key endpoint',
  fields: [
    { ...baseUrlField, placeholder: 'https://models.example.com/v1' },
    { name: 'key', label: 'API key', secret: true },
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
): Promise<ApiKeyCheck> {
  const { baseUrl } = startOf(connection)
  const read = await checkKeyModelList(
    {
      issuer: new URL(baseUrl).host,
      checkUrl: `${baseUrl}/models`,
      header: 'Authorization',
      prefix: 'Bearer ',
      extraHeaders: {},
    },
    key,
    fetch,
    signal,
  )
  if ('answer' in read) {
    if (key === null && !read.answer.ok && read.answer.rejected)
      return { ok: false, reason: 'This endpoint requires a key.' }
    return read.answer
  }
  const body = await bodyOf(read.listed)
  if (typeof body !== 'object' || body === null || !('data' in body) || !Array.isArray(body.data))
    return { ok: false, reason: 'Check the model URL.' }
  return { ok: true }
}
