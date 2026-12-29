export const STORAGE_PART_IDS = [
  'workspace',
  'provider-conversations',
  'agent-output',
  'database',
  'backups',
  'plugins',
  'cache',
  'app-resources',
  'temp-files',
  'other-app-data',
  'other-workspaces',
  'tool-caches',
] as const

export type StoragePartId = (typeof STORAGE_PART_IDS)[number]
/** The parts that make up BroCrew's own total; the tool caches are shown beside it. */
export const OVERVIEW_PART_IDS = STORAGE_PART_IDS.filter((id) => id !== 'tool-caches')

/** The data folder's folder of per-piece output folders, made by earlier versions of the app. */
export const WORKER_OUTPUT_DIRNAME = 'worker-output'
/** Why an unused item stays in the temp folder: work saved nowhere else, or nothing could tell. */
export type KeptWhy = 'unsaved' | 'unsure'
export interface StorageLocation {
  readonly part: StoragePartId
  readonly segments: readonly string[]
}
/** Other tools' caches in the person's home: shown on the page, never in BroCrew's total. */
export const TOOL_CACHES: StorageLocation = { part: 'tool-caches', segments: [] }
export type StorageError =
  | 'invalid-location'
  | 'outside-data'
  | 'linked-path'
  | 'unavailable'
  | 'not-directory'
  | 'limit'
  | 'cancelled'
  | 'busy'
export interface StoragePart {
  readonly id: StoragePartId
  readonly bytes: number | null
  readonly partial: boolean
  readonly error?: StorageError
  /** How many unused temp items were kept for their unsaved work. */
  readonly kept?: number
}
export interface StorageOverview {
  /** Sum of the measured parts, excluding unavailable parts. */
  readonly totalBytes: number
  readonly freeBytes: number | null
  readonly measuredAt: number
  readonly parts: readonly StoragePart[]
  readonly partial: boolean
  readonly error?: StorageError
}
export type StorageEntry = {
  readonly name: string
  readonly revealable?: false
  readonly kept?: KeptWhy
} & (
  | {
      readonly bytes: number
      readonly isDirectory: boolean
      readonly isLink?: false
      /** The walk stopped short, at a limit or an error: the bytes are what it measured. */
      readonly partial?: true
    }
  | { readonly bytes: null; readonly isDirectory: false; readonly isLink: true }
)
export interface StorageDirectory {
  readonly location: StorageLocation
  /** At most ten immediate children, descending by recursively measured bytes. */
  readonly entries: readonly StorageEntry[]
  readonly smallerCount: number
  readonly smallerBytes: number
  readonly totalBytes: number
  readonly partial: boolean
  readonly error?: StorageError
}
export type StorageAction =
  { readonly ok: true } | { readonly ok: false; readonly error: StorageError }
/** A finished prune says how many old backups it removed. */
export type PruneReply =
  | { readonly ok: true; readonly removed: number }
  | { readonly ok: false; readonly error: StorageError }
export type CacheClearState = { readonly id: number } & (
  | { readonly status: 'clearing' | 'pending' | 'complete' }
  | { readonly status: 'failed'; readonly error: StorageError }
)
/** An accepted request carries its state; only complete means the cache was cleared. */
export type CacheClearReply =
  | { readonly ok: true; readonly operation: CacheClearState }
  | { readonly ok: false; readonly error: StorageError }
/** One of agents' own folders, as the list shows it. */
export interface AgentOwnFolder {
  readonly id: string
  readonly name: string
  /** Where it lies, for showing it in the file manager. */
  readonly location: StorageLocation
  /** The agent's profile; null when nothing says whose it is. */
  readonly profile: string | null
  /** The conversations that worked in it, the newest first. */
  readonly conversations: readonly string[]
  readonly bytes: number
  /** Not all of it could be read: the bytes are what was measured. */
  readonly partial: boolean
  readonly changedAt: number
}
export type OwnFoldersReply =
  | { readonly ok: true; readonly folders: readonly AgentOwnFolder[] }
  | { readonly ok: false; readonly error: StorageError }
/** Why a folder the person chose is still there. */
export type FolderStayed = 'in-use' | 'changed' | 'no-room' | 'refused'
/** What became of each folder, by id: null for one that is in the Trash now. */
export type TrashReply =
  | { readonly ok: true; readonly stayed: Readonly<Record<string, FolderStayed | null>> }
  | { readonly ok: false; readonly error: StorageError }
/** What Git says of each folder's work, by id: null when it knows of none unsaved. */
export type UnsavedReply =
  | { readonly ok: true; readonly unsaved: Readonly<Record<string, KeptWhy | null>> }
  | { readonly ok: false; readonly error: StorageError }
export interface StorageBridge {
  freeSpace(): Promise<number | null>
  /** Whether the disk BroCrew saves to has too little room left. */
  /** Null when there is no reading. */
  nearlyFull(): Promise<boolean | null>
  measure(): Promise<StorageOverview>
  children(location: StorageLocation): Promise<StorageDirectory>
  reveal(location?: StorageLocation): Promise<StorageAction>
  clearCache(): Promise<CacheClearReply>
  watchCacheClear(
    onState: (state: CacheClearState | null) => void,
    onError: (error: unknown) => void,
  ): () => void
  pruneBackups(): Promise<PruneReply>
  /** Agents' own folders, the largest first. */
  ownFolders(): Promise<OwnFoldersReply>
  /** Looks for unsaved work in folders of the last list. */
  checkOwnFolders(ids: readonly string[]): Promise<UnsavedReply>
  /** Moves folders of the last list to the Trash, each only as it was listed. */
  trashOwnFolders(ids: readonly string[]): Promise<TrashReply>
}
export const STORAGE_CHANNELS = {
  freeSpace: 'storage:free-space',
  nearlyFull: 'storage:nearly-full',
  measure: 'storage:measure',
  children: 'storage:children',
  reveal: 'storage:reveal',
  clearCache: 'storage:clear-cache',
  pruneBackups: 'storage:prune-backups',
  ownFolders: 'storage:own-folders',
  checkOwnFolders: 'storage:check-own-folders',
  trashOwnFolders: 'storage:trash-own-folders',
  watchCacheClear: 'storage:watch-cache-clear',
  unwatchCacheClear: 'storage:unwatch-cache-clear',
  cacheClearChanged: 'storage:cache-clear-changed',
} as const

export function isStorageLocation(value: unknown): value is StorageLocation {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const input = value as Record<string, unknown>
  return (
    Object.keys(input).every((key) => key === 'part' || key === 'segments') &&
    STORAGE_PART_IDS.includes(input.part as StoragePartId) &&
    Array.isArray(input.segments) &&
    input.segments.length <= 64 &&
    input.segments.every(
      (segment: unknown) =>
        typeof segment === 'string' &&
        segment.length > 0 &&
        segment.length <= 255 &&
        segment !== '.' &&
        segment !== '..' &&
        !/[\\/:]/u.test(segment) &&
        !Array.from(segment).some((character) => character.charCodeAt(0) < 32) &&
        !/[. ]$/u.test(segment) &&
        !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(segment),
    )
  )
}
