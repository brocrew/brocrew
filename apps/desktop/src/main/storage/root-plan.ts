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
): Promise<StorageRoots> {
  const canonical = async (path: string, part: StoragePartId): Promise<string> => {
    try {
      return await checked(path, part)
    } catch (error) {
      failed(part, error)
      return path
    }
  }
  const roaming = roots.roaming ? await canonical(roots.roaming, 'other-app-data') : undefined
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
  return {
    ...roots,
    data,
    roaming,
    workspace: mapped(roots.workspace),
    providers: mapped(roots.providers),
    output: mapped(roots.output),
    database: roots.database.map(mapped),
    backups: roots.backups.map(mapped),
    recovery: roots.recovery ? mapped(roots.recovery) : undefined,
    resources: mapped(roots.resources),
    plugins: await external(roots.plugins, 'plugins'),
    sharedPlugins: await external(roots.sharedPlugins, 'plugins'),
    cache: (await external(roots.cache, 'cache')) ?? null,
    workspaceRoots: roots.workspaceRoots?.map(mapped),
    pluginLayout: roots.pluginLayout
      ? {
          ...roots.pluginLayout,
          defaultRoot: mapped(roots.pluginLayout.defaultRoot),
          selections: roots.pluginLayout.selections.map((entry) => ({
            workspace: mapped(entry.workspace),
            root: mapped(entry.root),
          })),
        }
      : undefined,
  }
}
