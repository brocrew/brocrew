import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { DEFAULT_REQUEST_TIMEOUT_MSEC } from '@modelcontextprotocol/sdk/shared/protocol.js'
import { listEveryTool } from '@brobot2/runtime/external-mcp'
import type { AgentAttachmentView } from './contracts'
import type { PluginFailureStage } from '@brobot2/runtime/plugin-failure'
import { reportPluginToolFailure, type PluginToolDiagnostic } from '../tool-diagnostics'

export async function admittedPluginTools(
  view: AgentAttachmentView,
  diagnostic?: PluginToolDiagnostic,
) {
  const progress = (next: PluginFailureStage) => {
    try {
      diagnostic?.pending?.(next)
    } catch {
      /* A stage observer cannot fail the binding. */
    }
  }
  const exited =
    view.exited?.then(
      () => {
        throw Object.assign(new Error('Plugin host exited'), { code: 'process-exited' })
      },
      () => new Promise<never>(() => {}),
    ) ?? new Promise<never>(() => {})
  progress('binding-connection')
  const connection = await Promise.race([view.connection, exited])
  progress('binding-current')
  if (!view.current()) throw new Error('unavailable')
  progress('binding-endpoint')
  const endpoint = connection.mcp()
  const credential = endpoint.headers.Authorization.slice('Bearer '.length)
  const client = new Client({ name: 'brocrew-plugin-inventory', version: '1' })
  client.onerror = () => undefined
  const outcome = await (async () => {
    progress('binding-connect')
    await client.connect(
      new StreamableHTTPClientTransport(new URL(endpoint.url), {
        requestInit: { headers: endpoint.headers, redirect: 'error' },
      }),
    )
    progress('binding-inventory')
    const admitted = await listEveryTool(client, {
      signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MSEC),
    })
    progress('binding-current')
    if (!view.current()) throw new Error('unavailable')
    return { connection, endpoint, credential, admitted }
  })().then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  )
  try {
    await client.close()
  } catch {
    reportPluginToolFailure(diagnostic, 'transport-close-failed')
  }
  if (!outcome.ok) throw outcome.error
  return outcome.value
}
