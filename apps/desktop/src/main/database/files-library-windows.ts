import { randomUUID } from 'node:crypto'
import {
  libraryUnavailable,
  replacesRead,
  type FilesLibraryReader,
  type FilesLibraryRequest,
  type FilesLibraryResult,
} from '../../shared/files-library'
import { changesWhatIsRead, committedRevision } from '../db/committed-revision'
import type { AppDatabase } from '../db/connection'

/**
 * What a Files reading reads. A conversation's own row is left out: Files reads only its id and
 * identity, both written when the row is made (the session store's `writeIdentityOnSession`), and
 * its removal is a whole `deleted` change. Every ordinary append rewrites that row's status.
 */
const changesWhatFilesRead = changesWhatIsRead(
  new Set(['work', 'work_resource', 'agent_identity', 'derived_generation']),
  new Set(['work_retitled', 'replaced_by']),
)

/**
 * A revision that moves when what Files reads changed, or when another connection commits.
 * `moved` is told after each commit here that changed what Files reads.
 */
export const filesLibraryRevision = (db: AppDatabase, canRead: () => boolean, moved?: () => void) =>
  committedRevision(db, canRead, changesWhatFilesRead, moved)

/** Dedicated caches and native permits belong to one window in this workspace. */
export class FilesLibraryWindows {
  private readonly workspace = randomUUID()
  private readonly windows = new Map<
    string,
    { reader: FilesLibraryReader; givers: string[]; closing?: Promise<void> }
  >()
  private closed = false
  private nextAdmission = 0
  /** Each window's current reads, by ticket: a read stays current until one replaces it. */
  private readonly admissions = new Map<string, Map<number, FilesLibraryRequest['operation']>>()
  constructor(private readonly start: () => FilesLibraryReader) {}

  admit(owner: string, operation: FilesLibraryRequest['operation']): number {
    const ticket = ++this.nextAdmission
    const current = this.admissions.get(owner) ?? new Map()
    for (const [held, older] of current) if (replacesRead(operation, older)) current.delete(held)
    current.set(ticket, operation)
    this.admissions.set(owner, current)
    return ticket
  }
  isCurrent(owner: string, ticket: number): boolean {
    return !this.closed && this.admissions.get(owner)?.has(ticket) === true
  }

  async read(
    owner: string,
    request: FilesLibraryRequest,
    revision: string,
    givers?: readonly string[],
  ): Promise<FilesLibraryResult> {
    if (this.closed) return libraryUnavailable('closed')
    let window = this.windows.get(owner)
    if (window?.closing !== undefined) {
      await window.closing
      if (this.closed) return libraryUnavailable('closed')
      window = this.windows.get(owner)
    }
    if (window === undefined) {
      window = { reader: this.start(), givers: [] }
      this.windows.set(owner, window)
    }
    if (request.operation === 'query') window.givers = [...(givers ?? [])]
    return window.reader.read(request, {
      workspace: this.workspace,
      givers: [...window.givers],
      hostRevision: revision,
    })
  }
  async closeWindow(owner: string): Promise<void> {
    const window = this.windows.get(owner)
    if (window?.closing !== undefined) {
      await window.closing
      return
    }
    const admission = this.admit(owner, 'release')
    const forget = (): void => {
      const current = this.admissions.get(owner)
      current?.delete(admission)
      if (current?.size === 0) this.admissions.delete(owner)
    }
    if (window === undefined) {
      forget()
      return
    }
    window.closing ??= window.reader.close().finally(() => {
      if (this.windows.get(owner) === window) this.windows.delete(owner)
      forget()
    })
    await window.closing
  }
  async close(): Promise<void> {
    this.closed = true
    await Promise.all([...this.windows.keys()].map((owner) => this.closeWindow(owner)))
  }
}
