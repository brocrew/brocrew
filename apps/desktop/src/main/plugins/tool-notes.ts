import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { listEveryTool } from '@brobot2/runtime/external-mcp'
import { FILE_FIELDS_META, WANTS_TO_META } from '../../../../../plugins/shared/tool-dispatch'

/** What a plugin's tool says to this app, beside its name and arguments. */
interface ToolNotes {
  /** The arguments that name files. */
  readonly files: readonly string[]
  /** What a call does, in words that complete "BroBot wants to". */
  readonly wantsTo?: string
}
export type PluginToolNotes = (route: {
  readonly url: string
  readonly bearer?: string
}) => Promise<ReadonlyMap<string, ToolNotes>>

/** One short line; anything else would not fit a title. */
const FITS_A_TITLE = /^[^\p{Cc}\p{Cs}\u2028\u2029]{1,80}$/u

/**
 * Reads the notes off a plugin's own tool list. A route's tools stay those it opened with, so its
 * list is read once, for every question and call that goes there: no one call's cancel ends it.
 */
export function pluginToolNotes(): PluginToolNotes {
  const read = new Map<string, ReturnType<PluginToolNotes>>()
  return (route) => {
    const key = `${route.url}\n${route.bearer ?? ''}`
    let known = read.get(key)
    if (known === undefined) {
      known = listed(route)
      read.set(key, known)
      known.catch(() => read.delete(key))
    }
    return known
  }
}

async function listed(route: Parameters<PluginToolNotes>[0]) {
  const client = new Client({ name: 'brocrew-plugin-tool-notes', version: '1' })
  const headers: Record<string, string> =
    route.bearer === undefined ? {} : { authorization: `Bearer ${route.bearer}` }
  await client.connect(
    new StreamableHTTPClientTransport(new URL(route.url), { requestInit: { headers } }),
  )
  try {
    const tools = await listEveryTool(client)
    return new Map(
      tools.map(({ name, _meta }): [string, ToolNotes] => {
        const files = _meta?.[FILE_FIELDS_META]
        const wantsTo = _meta?.[WANTS_TO_META]
        return [
          name,
          {
            files: Array.isArray(files) ? files.filter((one) => typeof one === 'string') : [],
            ...(typeof wantsTo === 'string' && FITS_A_TITLE.test(wantsTo) ? { wantsTo } : {}),
          },
        ]
      }),
    )
  } finally {
    await client.close().catch(() => {})
  }
}
