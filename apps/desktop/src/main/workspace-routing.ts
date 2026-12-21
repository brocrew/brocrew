import { writeAtomicallySync } from '@brobot2/runtime/atomic-write'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { WorkspaceUnavailable } from './workspace-startup'
import {
  claimPackagedWorkspace,
  packagedWorkspaceOwners,
  readRoutingFile,
  readWorkspacePolicy,
  routingFailure,
  routingPath,
  withWorkspaceListWrite,
  withinWorkspace as within,
  WorkspaceRoutingError,
} from './workspace-routing-store'
import { errorMessage } from '@brobot2/runtime/wire-values'
export { WORKSPACE_LIST_REFUSAL, WORKSPACE_POLICY_FILE } from './workspace-routing-store'

export const PACKAGED_WORKSPACE_LIST = 'packaged-workspaces.json'
export const OTHER_BUILD_REFUSAL = 'This workspace opens in the BroCrew app in Applications.'
export const PACKAGED_WORKSPACE_REFUSAL = "This workspace can't be opened in this app."
export function workspaceLaunchMessage(error: unknown): string {
  if (error instanceof WorkspaceUnavailable) {
    console.error(error)
    return "BroCrew couldn't open this workspace. Choose another workspace."
  }
  if (error instanceof WorkspaceRoutingError) {
    console.error(error)
    return "BroCrew couldn't read its list of workspaces. Try again."
  }
  return errorMessage(error)
}
interface Entry {
  path: string
  lastOpenedAt: number
}
function entries(value: unknown, file: string): Entry[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return routingFailure('malformed-list', file)
  const data = value as Record<string, unknown>
  if (data.version !== 1 || !Array.isArray(data.workspaces))
    return routingFailure('malformed-list', file)
  for (const row of data.workspaces) {
    if (typeof row !== 'object' || row === null || Array.isArray(row))
      return routingFailure('malformed-list', file)
    const one = row as Record<string, unknown>
    if (
      !routingPath(one.path) ||
      typeof one.lastOpenedAt !== 'number' ||
      !Number.isFinite(one.lastOpenedAt)
    )
      return routingFailure('malformed-list', file, typeof one.path === 'string' ? one.path : file)
  }
  return data.workspaces as Entry[]
}

function existingFolder(folder: string, file: string): boolean {
  try {
    return statSync(folder).isDirectory()
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')) return false
    return routingFailure('workspace-stat-failed', file, folder, error)
  }
}

/** Missing lists are seeded once; a policy keeps configured builds off the legacy list. */
export function workspaceRouting(
  appData: string,
  packaged: boolean,
  required = false,
  options: { readOnly?: boolean } = {},
) {
  const root = join(appData, '@brobot2')
  const policy = readWorkspacePolicy(appData, required)
  const listFile = join(root, PACKAGED_WORKSPACE_LIST)
  let list = readRoutingFile(listFile)
  if (packaged && !options.readOnly && !list && !policy) {
    const legacyPath = join(root, 'workspaces.json')
    const legacy = readRoutingFile(legacyPath)
    if (legacy) {
      entries(legacy.value, legacyPath)
      try {
        withWorkspaceListWrite(listFile, () => {
          try {
            writeAtomicallySync(listFile, legacy.text, { exclusive: true })
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          }
        })
      } catch (error) {
        return routingFailure('list-seed-failed', listFile, legacyPath, error)
      }
      list = readRoutingFile(listFile)
    }
  }
  const rows = list ? entries(list.value, listFile) : []
  if (packaged && !options.readOnly) {
    for (const row of rows) claimPackagedWorkspace(appData, row.path)
  }
  const owners = packagedWorkspaceOwners(appData)
  const known = (folder: string): boolean =>
    [...rows.map((row) => row.path), ...owners].some((root) => within(folder, root))
  const forbidden = packaged
    ? []
    : [...(policy?.developmentForbidden ?? []), ...rows.map((row) => row.path), ...owners]
  const refusal = (folder: string): string | null =>
    forbidden.some((one) => within(folder, one)) ? OTHER_BUILD_REFUSAL : null
  const reserved = policy ? [policy.firstWorkspace, ...policy.developmentForbidden] : []
  const creationRefusal = (folder: string): string | null =>
    refusal(folder) ??
    (packaged && (known(folder) || reserved.some((root) => within(folder, root)))
      ? PACKAGED_WORKSPACE_REFUSAL
      : null)
  const ordered = [...rows].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
  const latest = (
    policy || !packaged ? ordered[0] : ordered.find((row) => existingFolder(row.path, listFile))
  )?.path
  const first = latest ?? policy?.firstWorkspace
  return {
    listFile,
    first,
    refusal,
    creationRefusal,
    known,
    configured: policy !== undefined,
  }
}

/** Read immutable bundle metadata without importing Electron or changing its application name. */
export function requiresWorkspacePolicy(appPath: string): boolean {
  const file = join(appPath, 'package.json')
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof data !== 'object' || data === null || Array.isArray(data))
      return routingFailure('malformed-bundle-metadata', file)
    return (data as Record<string, unknown>).requireWorkspacePolicy === true
  } catch (error) {
    if (error instanceof WorkspaceRoutingError) throw error
    return routingFailure(
      error instanceof SyntaxError ? 'malformed-bundle-metadata' : 'bundle-read-failed',
      file,
      file,
      error,
    )
  }
}
