import { failedOverview, storageFreeBytes, StorageRootCoverage } from './overview'
import { isInside as insideData } from '@brobot2/shared/paths'
import { lstat, opendir, realpath } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { checkedStoragePath } from './checked-path'
import { StorageFailure, storageReason, isMissingStoragePath as missing } from './failure'
export { StorageFailure, storageReason } from './failure'
import { canonicalStorageRoots } from './root-plan'
import { StorageAccounting, otherStorageRoots, type StorageRoots } from './accounting'
import {
  STORAGE_PART_IDS,
  isStorageLocation,
  type StorageDirectory,
  type StorageError,
  type StorageEntry,
  type StorageLocation,
  type StorageOverview,
  type StoragePart,
  type StoragePartId,
} from '../../shared/storage'

export type { StorageRoots } from './accounting'
/**
 * Bounds file-system work, which an on-access scanner repeats. A measure keeps a tenth of
 * `entries` back for each root still to come, so a late root still gets a figure.
 */
const STORAGE_BOUNDS = { entries: 10_000, total: 50_000, depth: 64 } as const
/** A tool's cache can hold a hundred thousand files; the card fills in after the page shows. */
export const TOOL_CACHE_BOUNDS = { entries: 200_000, total: 300_000, depth: 64 } as const
/** Does not read file contents; a link met below a root is refused, not followed. */
export class StorageEngine {
  private visited = 0
  private allowance: number
  private spent = 0
  private canonicalData = ''
  private plan: StorageAccounting
  private scopeError?: StorageError
  private externalError?: StorageError
  private readonly observedRoots = new Set<string>()
  private readonly rootErrors = new Map<StoragePartId, StorageError>()
  constructor(
    private readonly roots: StorageRoots,
    private readonly bounds: {
      entries: number
      total: number
      depth: number
    } = STORAGE_BOUNDS,
    private readonly cancelled: () => boolean = () => false,
    private readonly progressed: () => void = () => {},
  ) {
    this.plan = new StorageAccounting(roots)
    this.allowance = bounds.entries
  }

  private checkpoint(): void {
    if (this.cancelled()) throw new StorageFailure('cancelled')
    this.visited++
    if (this.exhausted() || this.spent >= this.bounds.total) throw new StorageFailure('limit')
    this.spent++
    this.progressed()
  }

  private exhausted(): boolean {
    return this.visited > this.allowance || this.spent > this.bounds.total
  }

  private share(rootsLeft: number): number {
    const left = this.bounds.total - this.spent
    const held = Math.ceil(this.bounds.entries / 10) * (rootsLeft - 1)
    return Math.min(this.bounds.entries, Math.max(Math.floor(left / rootsLeft), left - held))
  }

  private async initialise(discover = true): Promise<void> {
    const stat = await lstat(this.roots.data)
    if (stat.isSymbolicLink()) throw new StorageFailure('linked-path')
    if (!stat.isDirectory()) throw new StorageFailure('not-directory')
    this.canonicalData = await realpath(this.roots.data)
    this.observedRoots.add(this.canonicalData)
    if (!discover) return
    const inspect = async (path: string, part: StoragePartId): Promise<string> => {
      const safe = await this.checked(path, part)
      this.observedRoots.add(safe)
      return safe
    }
    let planned = await canonicalStorageRoots(
      this.roots,
      this.canonicalData,
      inspect,
      (part, error) => {
        if (storageReason(error) === 'cancelled') throw error
        if (!missing(error)) this.rootErrors.set(part, storageReason(error))
      },
    )
    this.plan = new StorageAccounting(planned)
    const others: string[] = []
    const discoverPhase = (phase: 'roaming' | 'external') =>
      otherStorageRoots(
        planned,
        () => this.checkpoint(),
        others,
        (path) => inspect(path, 'other-workspaces'),
        (error) => {
          if (storageReason(error) === 'cancelled') throw error
          this.externalError ??= storageReason(error)
        },
        phase,
      )
    try {
      if (this.rootErrors.has('other-app-data'))
        this.scopeError = this.rootErrors.get('other-app-data')
      else await discoverPhase('roaming')
    } catch (error) {
      if (storageReason(error) === 'cancelled') throw error
      this.scopeError = storageReason(error)
    }
    if (
      planned.workspaceHome ||
      planned.workspaceRoots?.length ||
      planned.pluginLayout?.selections.length
    ) {
      // Establish roaming coverage first; external expansion shares the request total.
      this.visited = 0
      this.allowance = this.bounds.entries
      try {
        planned = await canonicalStorageRoots(
          planned,
          this.canonicalData,
          inspect,
          (part, error) => {
            if (storageReason(error) === 'cancelled') throw error
            if (!missing(error)) this.rootErrors.set(part, storageReason(error))
          },
          true,
        )
        this.plan = new StorageAccounting(planned, others)
        await discoverPhase('external')
      } catch (error) {
        if (storageReason(error) === 'cancelled') throw error
        this.externalError ??= storageReason(error)
      }
    }
    if (this.roots.scopeIncomplete || (this.roots.roaming && this.roots.plugins === undefined))
      this.scopeError ??= 'unavailable'
    this.plan = new StorageAccounting(
      {
        ...planned,
        scopeIncomplete: this.scopeError || planned.scopeIncomplete ? true : undefined,
      },
      others,
    )
  }

  private boundary(path: string, part?: StoragePartId): string {
    if (insideData(this.roots.data, path)) return this.roots.data
    if (insideData(this.canonicalData, path)) return this.canonicalData
    if (part === 'cache' || part === 'plugins') {
      const umbrella = [this.roots.roaming, this.plan.roots.roaming].find(
        (candidate) => candidate != null && insideData(candidate, path),
      )
      if (umbrella) return umbrella
    }
    const trusted =
      part === 'plugins'
        ? [
            this.roots.plugins,
            this.roots.sharedPlugins,
            this.plan.roots.plugins,
            this.plan.roots.sharedPlugins,
          ]
        : part === 'cache'
          ? [
              this.roots.cache ? dirname(this.roots.cache) : null,
              this.plan.roots.cache ? dirname(this.plan.roots.cache) : null,
            ]
          : part === 'other-workspaces'
            ? [
                this.roots.roaming,
                this.plan.roots.roaming,
                this.roots.workspaceHome,
                this.plan.roots.workspaceHome,
                ...(this.roots.workspaceRoots ?? []),
                ...(this.plan.roots.workspaceRoots ?? []),
                ...(this.roots.pluginLayout?.selections.flatMap((entry) => [
                  entry.workspace,
                  entry.root,
                ]) ?? []),
                ...(this.plan.roots.pluginLayout?.selections.flatMap((entry) => [
                  entry.workspace,
                  entry.root,
                ]) ?? []),
                ...this.plan.others,
              ]
            : part === 'other-app-data'
              ? [this.roots.roaming, this.plan.roots.roaming]
              : part === 'tool-caches'
                ? this.plan.paths(part)
                : part === 'app-resources'
                  ? [this.roots.pasted, this.plan.roots.pasted]
                  : []
    const root = trusted.find((candidate) => candidate != null && insideData(candidate, path))
    if (!root) throw new StorageFailure('outside-data')
    return root
  }

  /** Check every component below a host-resolved root; never follow a link encountered there. */
  private async checked(path: string, part?: StoragePartId): Promise<string> {
    this.checkpoint()
    const root = this.boundary(path, part)
    return checkedStoragePath(path, root, root === this.roots.data ? this.canonicalData : root)
  }

  private coverage(part: StoragePartId, whole = true): { error?: StorageError } {
    let error = this.rootErrors.get(part)
    if (part === 'other-workspaces') error ??= this.externalError
    if (
      (whole && part === 'plugins' && this.roots.plugins === undefined) ||
      (part === 'cache' && this.roots.cache === null) ||
      (whole && part === 'other-workspaces' && this.plan.partialOtherWorkspaces)
    )
      error ??= 'unavailable'
    if (part === 'other-app-data' || part === 'other-workspaces') error ??= this.scopeError
    return error === undefined ? {} : { error }
  }

  private depthOf(part: StoragePartId, segments: readonly string[]): number {
    return this.plan.virtual(part) ? Math.max(0, segments.length - 1) : segments.length
  }

  private async size(
    path: string,
    part: StoragePartId,
    segments: readonly string[],
    state: { error?: StorageError },
    rootState?: { started: boolean },
  ): Promise<number> {
    let bytes = 0
    let enumerating = false
    if (this.depthOf(part, segments) > this.bounds.depth) {
      state.error = 'limit'
      return 0
    }
    try {
      this.checkpoint()
      const stat = await lstat(path)
      if (stat.isSymbolicLink()) {
        if (this.plan.linkedPluginFolder(part, segments)) return 0
        throw new StorageFailure('linked-path')
      }
      const actual = await realpath(path)
      if (!insideData(path, actual)) throw new StorageFailure('outside-data')
      if (stat.isFile()) {
        if (rootState) rootState.started = true
        if (!this.plan.allowed(part, segments, true)) return 0
        return this.plan.counts(part, actual, segments) ? stat.size : 0
      }
      if (!stat.isDirectory()) {
        state.error ??= 'unavailable'
        return 0
      }
      if (!this.plan.mayContain(part, actual, segments)) {
        if (rootState) rootState.started = true
        return 0
      }
      const directory = await opendir(actual)
      if (rootState) rootState.started = true
      enumerating = true
      for await (const entry of directory) {
        this.checkpoint()
        const child = [...segments, entry.name]
        if (!this.plan.allowed(part, child)) continue
        bytes += await this.size(join(actual, entry.name), part, child, state)
        if (this.exhausted()) break
      }
      return bytes
    } catch (error) {
      if (missing(error) && !enumerating) {
        if (!rootState) state.error ??= 'unavailable'
        return 0
      }
      if (storageReason(error) === 'cancelled') throw error
      if (storageReason(error) === 'limit') {
        state.error = 'limit'
        return bytes
      }
      state.error ??= storageReason(error)
      return bytes
    }
  }

  private async emptyRecovery(path: string, safe: string): Promise<boolean> {
    if (
      this.plan.roots.recovery === undefined ||
      resolve(path) !== resolve(this.plan.roots.recovery)
    )
      return false
    this.checkpoint()
    const directory = await opendir(safe)
    try {
      return (await directory.read()) === null
    } finally {
      await directory.close()
    }
  }

  private locationPath(location: StorageLocation): string {
    if (!isStorageLocation(location) || !this.plan.allowed(location.part, location.segments))
      throw new StorageFailure('invalid-location')
    const paths = this.plan.paths(location.part)
    if (this.plan.virtual(location.part)) {
      const [first, ...rest] = location.segments
      const base = this.plan.groupedPaths(location.part).find((entry) => entry.name === first)?.path
      if (!base || (location.part === 'database' && rest.length))
        throw new StorageFailure('invalid-location')
      return join(base, ...rest)
    }
    return join(paths[0]!, ...location.segments)
  }

  async measure(): Promise<StorageOverview> {
    const parts: StoragePart[] = []
    const attempts = new StorageRootCoverage(parts)
    let freeBytes: number | null = null
    try {
      await this.initialise()
      freeBytes = await storageFreeBytes(this.canonicalData)
      const measured = STORAGE_PART_IDS.filter(
        (id) =>
          id !== 'tool-caches' &&
          (id !== 'other-workspaces' ||
            this.plan.others.length > 0 ||
            this.externalError !== undefined ||
            this.rootErrors.has(id)),
      )
      let rootsLeft = measured.reduce((n, id) => n + this.plan.paths(id).length, 0)
      for (const id of measured) {
        let bytes = 0
        const state = this.coverage(id)
        try {
          // A virtual part's roots are named by their group, as locationPath reads them.
          const roots = this.plan.virtual(id)
            ? this.plan.groupedPaths(id).map(({ name, path }) => ({ path, segments: [name] }))
            : this.plan.paths(id).map((path) => ({ path, segments: [] }))
          for (const { path, segments } of roots) {
            // A large root cannot spend every later root's steps.
            this.visited = 0
            this.allowance = this.share(rootsLeft--)
            try {
              const safe = await this.checked(path, id)
              bytes += await attempts.recover(path, id, state, async (root, coverage, started) =>
                this.size(
                  await this.checked(root.path, root.part),
                  root.part,
                  root.segments,
                  coverage,
                  started,
                ),
              )
              const rootState = { started: false }
              bytes += await this.size(safe, id, segments, state, rootState)
              if (!rootState.started && !state.error)
                attempts.absent({ path, part: id, segments }, true)
            } catch (error) {
              if (missing(error)) {
                attempts.absent({ path, part: id, segments }, this.observedRoots.has(path))
                continue
              }
              if (storageReason(error) === 'cancelled') throw error
              state.error ??= storageReason(error)
            }
          }
          parts.push({
            id,
            bytes: state.error && bytes === 0 ? null : bytes,
            partial: state.error !== undefined,
            ...state,
          })
        } catch (error) {
          parts.push({ id, bytes: bytes || null, partial: true, error: storageReason(error) })
        }
      }
      attempts.finish()
      return {
        totalBytes: parts.reduce((n, part) => n + (part.bytes ?? 0), 0),
        freeBytes,
        measuredAt: Date.now(),
        parts,
        partial: freeBytes === null || parts.some((part) => part.partial),
      }
    } catch (error) {
      return { ...failedOverview(storageReason(error)), freeBytes }
    }
  }

  async children(location: StorageLocation): Promise<StorageDirectory> {
    const empty = {
      location,
      entries: [],
      smallerCount: 0,
      smallerBytes: 0,
      totalBytes: 0,
      partial: true,
    }
    try {
      if (!isStorageLocation(location)) throw new StorageFailure('invalid-location')
      // Other tools' folders need none of BroCrew's workspaces found first.
      await this.initialise(location.part !== 'tool-caches')
      const entries: StorageEntry[] = []
      let smallerCount = 0
      let smallerBytes = 0
      const state = this.coverage(location.part, location.segments.length === 0)
      const keep = (entry: StorageEntry): void => {
        entries.push(entry)
        entries.sort((a, b) => (b.bytes ?? -1) - (a.bytes ?? -1) || a.name.localeCompare(b.name))
        if (entries.length > 10) {
          const smaller = entries.pop()!
          smallerCount++
          smallerBytes += smaller.bytes ?? 0
        }
      }
      const include = async (
        entry: {
          name: string
          path: string
          segments: readonly string[]
        },
        observed = false,
      ): Promise<boolean> => {
        try {
          const safe = await this.checked(entry.path, location.part)
          observed = true
          const stat = await lstat(safe)
          if (stat.isDirectory() && !this.plan.mayContain(location.part, safe, entry.segments))
            return true
          if (!stat.isFile() && !stat.isDirectory()) {
            state.error ??= 'unavailable'
            return true
          }
          if (stat.isFile() && !this.plan.counts(location.part, safe, entry.segments)) return true
          if (
            location.part === 'backups' &&
            location.segments.length === 0 &&
            stat.isDirectory() &&
            (await this.emptyRecovery(entry.path, safe))
          )
            return true
          const row: { error?: StorageError } = {}
          const bytes = await this.size(safe, location.part, entry.segments, row)
          if (row.error) state.error ??= row.error
          keep({
            name: entry.name,
            bytes,
            isDirectory: stat.isDirectory(),
            ...(location.part === 'plugins' && entry.path === this.plan.roots.providers
              ? { revealable: false as const }
              : {}),
            ...(row.error ? { partial: true as const } : {}),
          })
        } catch (error) {
          const reason = storageReason(error)
          if (reason === 'cancelled') throw error
          if (reason === 'linked-path') {
            keep({ name: entry.name, bytes: null, isDirectory: false, isLink: true })
          }
          const keptOnce =
            reason === 'linked-path' && this.plan.linkedPluginFolder(location.part, entry.segments)
          if (!keptOnce && (observed || this.observedRoots.has(entry.path) || !missing(error)))
            state.error ??= reason
          if (reason === 'limit') return false
        }
        return true
      }
      // The request total still applies.
      if (this.plan.virtual(location.part) && location.segments.length === 0) {
        const groups = this.plan.groupedPaths(location.part)
        let rootsLeft = groups.length
        for (const entry of groups) {
          this.visited = 0
          // Each tool keeps a share, as a measure's roots do, so a huge one cannot hide the rest.
          if (location.part === 'tool-caches') this.allowance = this.share(rootsLeft--)
          if (!(await include({ ...entry, segments: [entry.name] }))) break
        }
      } else {
        const path = this.locationPath(location)
        const safe = await this.checked(path, location.part)
        if (!(await lstat(safe)).isDirectory()) throw new StorageFailure('not-directory')
        const directory = await opendir(safe)
        try {
          for await (const entry of directory) {
            this.visited = 0
            this.checkpoint()
            const segments = [...location.segments, entry.name]
            if (
              this.plan.allowed(location.part, segments) &&
              !(await include({ name: entry.name, path: join(path, entry.name), segments }, true))
            )
              break
          }
        } catch (error) {
          if (storageReason(error) === 'cancelled') throw error
          state.error ??= storageReason(error)
        }
      }
      return {
        location,
        entries,
        smallerCount,
        smallerBytes,
        totalBytes: smallerBytes + entries.reduce((n, entry) => n + (entry.bytes ?? 0), 0),
        partial: state.error !== undefined,
        ...state,
      }
    } catch (error) {
      return { ...empty, error: storageReason(error) }
    }
  }

  async reveal(location?: StorageLocation): Promise<{ path: string }> {
    if (location && !isStorageLocation(location)) throw new StorageFailure('invalid-location')
    await this.initialise(location?.part === 'other-workspaces')
    if (location && this.plan.virtual(location.part) && location.segments.length === 0) {
      for (const path of this.plan.paths(location.part)) {
        if (location.part === 'plugins' && path === this.plan.roots.providers) continue
        try {
          const safe = await this.checked(path, location.part)
          const stat = await lstat(safe)
          if (
            location.part === 'backups' &&
            stat.isDirectory() &&
            (await this.emptyRecovery(path, safe))
          )
            continue
          if (location.part === 'database' ? stat.isFile() : stat.isDirectory())
            return { path: safe }
        } catch (error) {
          if (!missing(error)) throw error
        }
      }
      throw new StorageFailure('unavailable')
    }
    return {
      path: await this.checked(
        location ? this.locationPath(location) : this.roots.data,
        location?.part,
      ),
    }
  }
}

export { insideData }
