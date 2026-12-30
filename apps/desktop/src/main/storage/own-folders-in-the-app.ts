import { existsSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import type {
  AgentOwnFolder,
  FolderStayed,
  KeptWhy,
  OwnFoldersReply,
  TrashReply,
  UnsavedReply,
} from '../../shared/storage'
import type { AppDatabase } from '../db/connection'
import { conversationFolders } from '../database/index'
import { providerHomesRoot } from '../profiles'
import { WORKER_OUTPUT_DIRNAME } from '../../shared/storage'
import { isWorkedIn, type ConversationFolder, type OwnFolderSeen } from './own-folders'
import type { StorageRequest, StorageService } from './service'
import { roomInTheWindowsBin } from './windows-bin'

/** Git and the list of open files answer late in a large folder; the walk itself says it goes on. */
export const OWN_FOLDERS_STALL_MS = 5 * 60_000

export interface OwnFolderActions {
  readonly conversations: () => readonly ConversationFolder[]
  /** Moves a folder to the system's Trash (`shell.trashItem`), or fails and leaves it whole. */
  readonly trash: (path: string) => Promise<void>
  /** What still fits in the Trash of a path's disk before something else has to leave it. */
  readonly roomInTheTrash: (path: string) => Promise<number>
  readonly platform?: NodeJS.Platform
}
type Ask = (request: StorageRequest) => ReturnType<StorageService['run']>

/** The list the person chooses from, and what they chose: only folders of the last list can go. */
export class OwnFoldersInTheApp {
  private listed = new Map<string, OwnFolderSeen>()
  /** What the person was told of each folder's work; one not asked about can't go. */
  private told = new Map<string, KeptWhy | null>()
  private trashing = false
  constructor(
    private readonly roots: { readonly providers: string; readonly output: string },
    private readonly actions: OwnFolderActions,
  ) {}

  async list(ask: Ask): Promise<OwnFoldersReply> {
    const read = await ask({
      kind: 'own-folders',
      conversations: this.actions.conversations(),
    })
    if (!read.ok) return read
    const seen = read.value as readonly OwnFolderSeen[]
    this.listed = new Map(seen.map((folder) => [folder.path, folder]))
    this.told.clear()
    return { ok: true, folders: seen.map((folder) => this.shown(folder)) }
  }

  private shown(folder: OwnFolderSeen): AgentOwnFolder {
    const { path, profile, conversations, bytes, partial, changedAt } = folder
    const inAHome = relative(this.roots.providers, path)
    return {
      id: path,
      name: basename(path),
      location: inAHome.startsWith('..')
        ? { part: 'agent-output', segments: [basename(path)] }
        : { part: 'workspace', segments: [basename(this.roots.providers), ...inAHome.split(sep)] },
      profile,
      conversations,
      bytes,
      partial,
      changedAt,
    }
  }

  async check(ids: unknown, ask: Ask): Promise<UnsavedReply> {
    const folders = this.chosen(ids)
    if (folders === null) return { ok: false, error: 'invalid-location' }
    const read = await ask({ kind: 'unsaved-in-own-folders', folders })
    if (!read.ok) {
      // The page says of these that they may have unsaved work.
      if (read.error !== 'cancelled') for (const { path } of folders) this.told.set(path, 'unsure')
      return read
    }
    const why = read.value as readonly (KeptWhy | null)[]
    const unsaved = Object.fromEntries(folders.map(({ path }, at) => [path, why[at] ?? null]))
    for (const [path, one] of Object.entries(unsaved)) this.told.set(path, one)
    return { ok: true, unsaved }
  }

  async trash(ids: unknown, ask: Ask): Promise<TrashReply> {
    const folders = this.chosen(ids)
    if (folders === null) return { ok: false, error: 'invalid-location' }
    if (this.trashing) return { ok: false, error: 'busy' }
    this.trashing = true
    try {
      const stayed: Record<string, FolderStayed | null> = {}
      // As it was when the person pressed the button: a list read meanwhile starts its own.
      const told = new Map(this.told)
      for (const folder of folders) {
        const { path } = folder
        // Whatever fails, the page is told of each folder whether it is still there.
        stayed[path] = await this.move(folder, told.get(path), ask).catch(() =>
          existsSync(path) ? 'refused' : null,
        )
      }
      return { ok: true, stayed }
    } finally {
      this.trashing = false
    }
  }

  private async move(
    folder: OwnFolderSeen,
    unsaved: KeptWhy | null | undefined,
    ask: Ask,
  ): Promise<FolderStayed | null> {
    const { path } = folder
    if (unsaved === undefined) return 'changed'
    const now = await ask({
      kind: 'check-own-folder-for-trash',
      folder,
      unsaved,
      conversations: this.actions.conversations(),
    })
    // Nobody could say that it is not in use, so it stays, as it does in the temp folder.
    if (!now.ok) return 'in-use'
    if (typeof now.value === 'string') return now.value
    if (now.value === null || !('inTheBin' in now.value)) return 'in-use'
    const room = await this.actions.roomInTheTrash(path)
    if (room === 0 || room < now.value.inTheBin) return 'no-room'
    // The looks took a while, and a conversation may have started in it since.
    if (isWorkedIn(path, this.actions.conversations())) return 'in-use'
    try {
      await this.actions.trash(path)
    } catch {
      // Windows refuses a folder something in it is open in, and leaves it whole.
      return (this.actions.platform ?? process.platform) === 'win32' ? 'in-use' : 'refused'
    }
    if (existsSync(path)) return 'refused'
    this.listed.delete(path)
    return null
  }

  private chosen(ids: unknown): readonly OwnFolderSeen[] | null {
    if (!Array.isArray(ids)) return null
    const folders = [...new Set(ids)].map((id) => this.listed.get(id as string))
    return folders.every((one) => one !== undefined) ? folders : null
  }
}

/** Agents' own folders in a workspace's data folder. */
export function ownFoldersOf(
  data: string,
  db: () => AppDatabase | null,
  host: { workInFlight(): Iterable<string> },
  system: { trashItem(path: string): Promise<void> },
): OwnFoldersInTheApp {
  return new OwnFoldersInTheApp(
    { providers: providerHomesRoot(data), output: join(data, WORKER_OUTPUT_DIRNAME) },
    {
      conversations: () => conversationFolders(db()!, new Set(host.workInFlight())),
      trash: (path) => system.trashItem(path),
      roomInTheTrash: process.platform === 'win32' ? roomInTheWindowsBin : async () => Infinity,
    },
  )
}
