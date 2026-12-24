import { storageReason } from './failure'
import { isInside } from '@brobot2/shared/paths'
import { lstat, opendir } from 'node:fs/promises'
import { BROBOT_FOLDER_SIGNS } from '../workspace-signs'
import { selectsDefaultPlugins, type PluginStorageLayout } from '../plugins/root-layout'
import { samePath } from '../same-folder'
import { WORKSPACE_FILE } from '../data-folder'
import { basename, join, relative, sep } from 'node:path'
import { STORAGE_PART_IDS, type StoragePartId } from '../../shared/storage'
import {
  isAProfilesWork,
  isProviderHistory,
  isProviderPluginData,
  isProviderPluginFolder,
  mayHoldAProfilesWork,
  mayHoldProviderHistory,
  mayHoldProviderPlugins,
} from '../providers/worker-safe'
export interface StorageRoots {
  readonly roaming?: string
  readonly workspaceRoots?: readonly string[]
  readonly workspaceHome?: string
  readonly scopeIncomplete?: true
  readonly pluginLayout?: PluginStorageLayout
  readonly data: string
  readonly workspace: string
  readonly providers: string
  readonly output: string
  /** The agents' temp folder. */
  readonly temp?: string
  readonly database: readonly string[]
  readonly backups: readonly string[]
  readonly recovery?: string
  /** null is intentionally absent; undefined means root resolution failed. */
  readonly plugins: string | null | undefined
  readonly sharedPlugins?: string | null
  readonly cache: string | null
  readonly resources: string
  /** Pasted pictures and phone-sent files, kept beside the data folder. */
  readonly pasted?: string
  /** Other tools' cache folders, by the name the page shows. */
  readonly toolCaches?: readonly { readonly name: string; readonly path: string }[]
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
        others.some((path) => isInside(path, selected.root)),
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
      case 'temp-files':
        return this.roots.temp ? [this.roots.temp] : []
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
        return [this.roots.resources, ...(this.roots.pasted ? [this.roots.pasted] : [])]
      case 'other-workspaces':
        return this.others
      case 'tool-caches':
        return (this.roots.toolCaches ?? []).map((tool) => tool.path)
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
      'tool-caches',
      'app-resources',
    ].includes(part)
  }

  groupedPaths(part: StoragePartId): { name: string; path: string }[] {
    return this.groups.get(part)!
  }

  private makeGroups(part: StoragePartId): { name: string; path: string }[] {
    if (part === 'tool-caches') return [...(this.roots.toolCaches ?? [])]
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

  /** A home's plugin folder may be a link to the settings home's, where it is counted. */
  linkedPluginFolder(part: StoragePartId, segments: readonly string[]): boolean {
    if (part !== 'plugins') return false
    const group = this.groupedPaths(part).find((root) => root.name === segments[0])
    return group?.path === this.roots.providers && isProviderPluginFolder(segments.slice(1))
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

  private activeSharedData(path: string): boolean {
    return [this.roots.plugins, this.roots.sharedPlugins, this.roots.cache].some(
      (root) => root != null && isInside(root, path),
    )
  }

  owner(path: string): StoragePartId | undefined {
    // Other workspaces take priority over broad active or residual roots. Specific active
    // categories retain their existing precedence, including an output folder inside Workspace.
    for (const part of this.precedence) {
      if (part === 'other-app-data' && this.uncertainResidual(path)) continue
      if (part === 'other-workspaces' && this.activeSharedData(path)) continue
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
    if (part === 'other-workspaces' && this.activeSharedData(path)) return false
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
  externalFailed: (error: unknown) => void,
  phase: 'roaming' | 'external',
): Promise<void> {
  const roaming = (path: string): boolean => !!roots.roaming && isInside(roots.roaming, path)
  const eligible = (path: string): boolean =>
    !isInside(roots.data, path) && !isInside(path, roots.data)
  const recognized = async (path: string, named: boolean): Promise<boolean> => {
    for (const sign of named ? [...BROBOT_FOLDER_SIGNS, WORKSPACE_FILE] : BROBOT_FOLDER_SIGNS) {
      step()
      try {
        await lstat(join(path, sign))
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    step()
    await lstat(path)
    return false
  }
  const keep = async (path: string, verify = false): Promise<boolean> => {
    if (!eligible(path)) return false
    step()
    let safe: string
    try {
      safe = await checked(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw error
    }
    if (!eligible(safe)) return false
    const stat = await lstat(safe)
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false
    if (verify && !(await recognized(safe, true))) return false
    if (!others.some((one) => isInside(one, safe))) {
      for (let index = others.length - 1; index >= 0; index--)
        if (isInside(safe, others[index]!)) others.splice(index, 1)
      others.push(safe)
    }
    return true
  }
  const attempt = async (run: () => Promise<void>): Promise<void> => {
    try {
      await run()
    } catch (error) {
      if (phase === 'roaming' || storageReason(error) === 'limit') throw error
      externalFailed(error)
    }
  }
  const scan = async (parent: string, named: boolean): Promise<void> => {
    let safe: string
    try {
      safe = await checked(parent)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    step()
    const directory = await opendir(safe)
    for await (const entry of directory) {
      step()
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const path = join(parent, entry.name)
      if (!eligible(path) || (roots.sharedPlugins && samePath(path, roots.sharedPlugins))) continue
      await attempt(async () => {
        const candidate = await checked(path)
        if (!(await recognized(candidate, named))) return
        if (!(await keep(candidate))) throw new Error('Workspace disappeared')
      })
    }
  }
  const candidates = new Set([
    ...(roots.workspaceRoots ?? []),
    ...(roots.pluginLayout?.selections.map((entry) => entry.workspace) ?? []),
  ])
  for (const path of candidates)
    if (roaming(path) === (phase === 'roaming'))
      await attempt(async () => {
        await keep(path, !roaming(path))
      })
  if (phase === 'external' && roots.workspaceHome)
    await attempt(() => scan(roots.workspaceHome!, true))
  if (phase === 'roaming' && roots.roaming) await scan(roots.roaming, false)
  const workspaces = others.filter((path) => roaming(path) === (phase === 'roaming'))
  for (const selected of roots.pluginLayout?.selections ?? [])
    if (
      roaming(selected.root) === (phase === 'roaming') &&
      (!roots.plugins || !samePath(roots.plugins, selected.root))
    )
      await attempt(async () => {
        await keep(selected.root)
      })
  if (roots.pluginLayout) {
    for (const workspace of workspaces) {
      await attempt(async () => {
        const selected = roots.pluginLayout!.selections.some((entry) =>
          samePath(entry.workspace, workspace),
        )
        if (selected) return
        step()
        let markerPresent = true
        try {
          await lstat(join(workspace, roots.pluginLayout!.marker))
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          markerPresent = false
        }
        if (!markerPresent && !(await keep(workspace))) throw new Error('Workspace disappeared')
        if (!selectsDefaultPlugins(markerPresent, selected))
          throw new Error('Unresolved plugin selection')
        if (roots.plugins === undefined) throw new Error('Unresolved active plugin selection')
        if (!roots.plugins || !samePath(roots.plugins, roots.pluginLayout!.defaultRoot))
          await keep(roots.pluginLayout!.defaultRoot)
      })
    }
  }
}
