import type { PluginNodeReady } from '../node-host'
import { readAdminJson } from './admin-read'

export function readPluginConfiguration(
  connection: PluginNodeReady,
  signal: AbortSignal,
  workspaceId: string,
) {
  const admin = connection.admin()
  const headers = { ...admin.headers, 'X-BroCrew-Workspace': workspaceId }
  return readAdminJson(admin.url + '/configuration', headers, signal, 512 * 1024)
}
export async function applyPluginConfiguration(
  connection: PluginNodeReady,
  payload: unknown,
  configRevision: number,
  signal: AbortSignal,
  workspaceId: string,
): Promise<void> {
  const admin = connection.admin()
  const response = await fetch(admin.url + '/configuration', {
    method: 'POST',
    redirect: 'error',
    headers: {
      ...admin.headers,
      'Content-Type': 'application/json',
      'X-BroCrew-Workspace': workspaceId,
    },
    body: JSON.stringify({ payload, configRevision }),
    // Long enough for a plugin's slow first start (8.5 s measured), and shorter than the
    // Settings channel's 180 s call limit, so a stuck change fails on its own page.
    signal: AbortSignal.any([signal, AbortSignal.timeout(150_000)]),
  })
  const reply = await response.json()
  if (!response.ok)
    throw new Error(
      typeof reply === 'object' && reply !== null && 'error' in reply && reply.error != null
        ? String(reply.error)
        : `Plugin configuration failed (${response.status}).`,
    )
  if (
    typeof reply !== 'object' ||
    reply === null ||
    !('applied' in reply) ||
    reply.applied !== true
  )
    throw new Error('Plugin configuration was not applied.')
}
