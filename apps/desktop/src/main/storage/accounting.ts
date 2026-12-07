import { isInside } from '@brobot2/shared/paths'
import { lstat, opendir } from 'node:fs/promises'
import { BROBOT_FOLDER_SIGNS } from '../workspace-signs'
import { selectsDefaultPlugins, type PluginStorageLayout } from '../plugins/root-layout'
import { samePath } from '../same-folder'
import { basename, join, relative, sep } from 'node:path'
import { STORAGE_PART_IDS, type StoragePartId } from '../../shared/storage'
import {
  isAProfilesWork,
  isProviderHistory,
  isProviderPluginData,
  mayHoldAProfilesWork,
  mayHoldProviderHistory,
  mayHoldProviderPlugins,
} from '../providers/workspace-layout.mjs'
export interface StorageRoots {
  readonly roaming?: string
  readonly workspaceRoots?: readonly string[]
  readonly scopeIncomplete?: true
  readonly pluginLayout?: PluginStorageLayout
  readonly data: string
  readonly workspace: string
  readonly providers: string
  readonly output: string
  readonly database: readonly string[]
  readonly backups: readonly string[]
  readonly recovery?: string
  /** null is intentionally absent; undefined means root resolution failed. */
  readonly plugins: string | null | undefined
  readonly sharedPlugins?: string | null
  readonly cache: string | null
  readonly resources: string
}

/** One ordered ownership plan, shared by totals and folder detail. No result or read order changes it. */
export class StorageAccounting {
  readonly partialOtherWorkspaces: boolean
  private readonly groups = new Map<StoragePartId, { name: string; path: string }[]>()
  private readonly precedence = [
    'other-workspaces',
    ...STORAGE_PART_IDS.filter((id) => id !== 'other-workspaces'),
  ] as StoragePartId[]
  constructor(
    readonly roots: StorageRoots,
    readonly others: readonly string[] = [],
  ) {
    this.partialOtherWorkspaces =
      roots.pluginLayout?.selections.some((selected) =>
        others.some((path) => samePath(path, selected.root)),
      ) ?? false
    for (const part of STORAGE_PART_IDS) this.groups.set(part, this.makeGroups(part))
  }

  paths(part: StoragePartId): readonly string[] {
    switch (part) {
      case 'workspace':
        return [this.roots.workspace, this.roots.providers]
      case 'provider-conversations':
        return [this.roots.providers]
      case 'agent-output':
        return [this.roots.output]
      case 'database':
        return this.roots.database
      case 'backups':
        return this.roots.backups
      case 'plugins':
        return [
          ...(this.roots.plugins ? [this.roots.plugins] : []),
          ...(this.roots.sharedPlugins ? [this.roots.sharedPlugins] : []),
          this.roots.providers,
        ]
      case 'cache':
        return this.roots.cache ? [this.roots.cache] : []
      case 'app-resources':
        return [this.roots.resources]
      case 'other-workspaces':
        return this.others
      case 'other-app-data':
        return this.roots.roaming && !isInside(this.roots.roaming, this.roots.data)
          ? [this.roots.roaming, this.roots.data]
          : [this.roots.roaming ?? this.roots.data]
    }
  }

  virtual(part: StoragePartId): boolean {
    return [
      'workspace',
      'database',
      'backups',
      'plugins',
      'other-workspaces',
      'other-app-data',
    ].includes(part)
  }

  groupedPaths(part: StoragePartId): { name: string; path: string }[] {
    return this.groups.get(part)!
  }

  private makeGroups(part: StoragePartId): { name: string; path: string }[] {
    const names = new Set<string>()
    return this.paths(part).map((path) => {
      const base = basename(path)
      let name = base,
        ordinal = 1
      while (names.has(name)) name = `${base} (${++ordinal})`
      names.add(name)
      return { name, path }
    })
  }

  allowed(part: StoragePartId, segments: readonly string[], asAFile = false): boolean {
    if (part === 'plugins') {
      const group = this.groupedPaths(part).find((root) => root.name === segments[0])
      return (
        group?.path !== this.roots.providers ||
        (asAFile ? isProviderPluginData : mayHoldProviderPlugins)(segments.slice(1))
      )
    }
    if (part === 'workspace') {
      if (segments[0] !== this.groupedPaths('workspace')[1]!.name) return true
      return (asAFile ? isAProfilesWork : mayHoldAProfilesWork)(segments.slice(1))
    }
    return (
      part !== 'provider-conversations' ||
      (asAFile ? isProviderHistory : mayHoldProviderHistory)(segments)
    )
  }

  private segments(
    part: StoragePartId,
    root: { name: string; path: string },
    path: string,
  ): string[] {
    const rel = relative(root.path, path)
    return [...(this.virtual(part) ? [root.name] : []), ...(rel ? rel.split(sep) : [])]
  }

  private uncertainResidual(path: string): boolean {
    return (
      this.roots.scopeIncomplete === true &&
      this.roots.roaming !== undefined &&
      isInside(this.roots.roaming, path) &&
      !isInside(this.roots.data, path) &&
      relative(this.roots.roaming, path).split(sep).length > 1
    )
  }

  owner(path: string): StoragePartId | undefined {
    // Other workspaces take priority over broad active or residual roots. Specific active
    // categories retain their existing precedence, including an output folder inside Workspace.
    for (const part of this.precedence) {
      if (part === 'other-app-data' && this.uncertainResidual(path)) continue
      for (const root of this.groupedPaths(part)) {
        if (isInside(root.path, path) && this.allowed(part, this.segments(part, root, path), true))
          return part
      }
    }
    return undefined
  }

  counts(part: StoragePartId, path: string, segments: readonly string[]): boolean {
    if (this.owner(path) !== part) return false
    if (!this.virtual(part)) return true
    return (
      this.groupedPaths(part).find(
        (root) =>
          isInside(root.path, path) && this.allowed(part, this.segments(part, root, path), true),
      )?.name === segments[0]
    )
  }

  mayContain(part: StoragePartId, path: string, segments: readonly string[] = []): boolean {
    if (this.virtual(part) && segments.length === 1) {
      const earlier = this.groupedPaths(part).find(
        (root) =>
          isInside(root.path, path) && this.allowed(part, this.segments(part, root, path), true),
      )
      if (earlier && earlier.name !== segments[0]) return false
    }
    if (
      part === 'other-app-data' &&
      this.roots.scopeIncomplete &&
      this.roots.roaming &&
      isInside(this.roots.roaming, path, { orSame: false }) &&
      !isInside(this.roots.data, path) &&
      !isInside(path, this.roots.data)
    )
      return false
    const possible = this.groupedPaths(part).some(
      (root) =>
        isInside(path, root.path) ||
        (isInside(root.path, path) && this.allowed(part, this.segments(part, root, path))),
    )
    if (!possible) return false
    const owner = this.owner(path)
    // A later broad category can own the ancestor while an earlier filtered category owns
    // descendants. Only an earlier category's fully assigned branch can exclude this part.
    return (
      owner === undefined ||
      owner === part ||
      this.precedence.indexOf(owner) > this.precedence.indexOf(part)
    )
  }
}

/** Inspect only named candidates and immediate umbrella children, under the request's budget. */
export async function otherStorageRoots(
  roots: StorageRoots,
  step: () => void,
  others: string[],
  checked: (path: string) => Promise<string>,
): Promise<void> {
  if (!roots.roaming) return
  const eligible = (path: string): boolean =>
    isInside(roots.roaming!, path) && !isInside(roots.data, path) && !isInside(path, roots.data)
  const keep = async (path: string): Promise<boolean> => {
    if (!eligible(path)) return false
    step()
    let safe: string
    try {
      safe = await checked(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
    const stat = await lstat(safe)
    const directory = stat.isDirectory() && !stat.isSymbolicLink()
    if (directory && !others.some((one) => samePath(one, safe))) others.push(safe)
    return directory
  }
  for (const path of roots.workspaceRoots ?? []) await keep(path)
  step()
  const directory = await opendir(roots.roaming)
  for await (const entry of directory) {
    step()
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    const path = join(roots.roaming, entry.name)
    if (!eligible(path) || (roots.sharedPlugins && samePath(path, roots.sharedPlugins))) continue
    const safe = await checked(path)
    for (const sign of BROBOT_FOLDER_SIGNS) {
      step()
      try {
        await lstat(join(safe, sign))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
        throw error
      }
      if (!(await keep(safe))) throw new Error('Workspace disappeared')
      break
    }
  }
  const workspaces = [...others]
  for (const selected of roots.pluginLayout?.selections ?? [])
    if (!roots.plugins || !samePath(roots.plugins, selected.root)) await keep(selected.root)
  if (roots.pluginLayout) {
    for (const workspace of workspaces) {
      const selected = roots.pluginLayout.selections.some((entry) =>
        samePath(entry.workspace, workspace),
      )
      if (selected) continue
      step()
      let markerPresent = true
      try {
        await lstat(join(workspace, roots.pluginLayout.marker))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        markerPresent = false
      }
      if (!markerPresent && !(await keep(workspace))) throw new Error('Workspace disappeared')
      if (!selectsDefaultPlugins(markerPresent, selected))
        throw new Error('Unresolved plugin selection')
      if (roots.plugins === undefined) throw new Error('Unresolved active plugin selection')
      if (!roots.plugins || !samePath(roots.plugins, roots.pluginLayout.defaultRoot))
        await keep(roots.pluginLayout.defaultRoot)
    }
  }
}
