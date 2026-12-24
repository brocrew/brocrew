import { storageReason } from './failure'
import { isInside } from '@brobot2/shared/paths'
import { join, relative } from 'node:path'
import type { StoragePartId } from '../../shared/storage'
import type { StorageRoots } from './accounting'

/** Resolve host-root aliases once, before ownership is used. Descendants stay lexical so links remain visible. */
export async function canonicalStorageRoots(
  roots: StorageRoots,
  data: string,
  checked: (path: string, part: StoragePartId) => Promise<string>,
  failed: (part: StoragePartId, error: unknown) => void,
  externalWorkspaces = false,
): Promise<StorageRoots> {
  const canonical = async (path: string, part: StoragePartId): Promise<string> => {
    try {
      return await checked(path, part)
    } catch (error) {
      failed(part, error)
      if (storageReason(error) === 'limit') throw error
      return path
    }
  }
  const roaming = externalWorkspaces
    ? roots.roaming
    : roots.roaming
      ? await canonical(roots.roaming, 'other-app-data')
      : undefined
  const mapped = (path: string): string => {
    if (isInside(roots.data, path)) return join(data, relative(roots.data, path))
    if (roots.roaming && roaming && isInside(roots.roaming, path))
      return join(roaming, relative(roots.roaming, path))
    return path
  }
  const external = async (path: string | null | undefined, part: StoragePartId) =>
    path == null
      ? path
      : isInside(roots.data, path) || (roots.roaming && isInside(roots.roaming, path))
        ? mapped(path)
        : canonical(path, part)
  const canonicalList = async (paths: readonly string[]): Promise<string[]> => {
    const resolved: string[] = []
    for (const path of new Set(paths)) resolved.push((await external(path, 'other-workspaces'))!)
    return resolved
  }
  const selections = []
  for (const entry of roots.pluginLayout?.selections ?? [])
    selections.push({
      workspace: externalWorkspaces
        ? (await external(entry.workspace, 'other-workspaces'))!
        : mapped(entry.workspace),
      root: externalWorkspaces
        ? (await external(entry.root, 'other-workspaces'))!
        : mapped(entry.root),
    })
  return {
    ...roots,
    data,
    roaming,
    workspace: mapped(roots.workspace),
    providers: mapped(roots.providers),
    output: mapped(roots.output),
    ...(roots.temp ? { temp: mapped(roots.temp) } : {}),
    database: roots.database.map(mapped),
    backups: roots.backups.map(mapped),
    recovery: roots.recovery ? mapped(roots.recovery) : undefined,
    resources: mapped(roots.resources),
    pasted: externalWorkspaces
      ? roots.pasted
      : ((await external(roots.pasted, 'app-resources')) ?? undefined),
    plugins: externalWorkspaces ? roots.plugins : await external(roots.plugins, 'plugins'),
    sharedPlugins: externalWorkspaces
      ? roots.sharedPlugins
      : await external(roots.sharedPlugins, 'plugins'),
    cache: externalWorkspaces ? roots.cache : ((await external(roots.cache, 'cache')) ?? null),
    workspaceRoots: roots.workspaceRoots
      ? externalWorkspaces
        ? await canonicalList(roots.workspaceRoots)
        : [...new Set(roots.workspaceRoots)].map(mapped)
      : undefined,
    workspaceHome: roots.workspaceHome
      ? externalWorkspaces
        ? ((await external(roots.workspaceHome, 'other-workspaces')) ?? undefined)
        : mapped(roots.workspaceHome)
      : undefined,
    pluginLayout: roots.pluginLayout
      ? {
          ...roots.pluginLayout,
          defaultRoot: mapped(roots.pluginLayout.defaultRoot),
          selections,
        }
      : undefined,
  }
}
