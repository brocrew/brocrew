import { createHash } from 'node:crypto'
import {
  FILES_FOUND_LISTED,
  MOST_FILES_SEARCHED,
  MOST_TEXT_SEARCHED,
  OLDER_FILES_COUNTED,
  formOfName,
  type DocumentContent,
  type DocumentForm,
  type ResourceRole,
} from '../../shared/documents'
import type {
  AgentIdentity,
  FilesKept,
  FilesKeptForWindow,
  FilesKeptScope,
  KeptFile,
  ResourceDrawing,
  ResourceReading,
  ResourceReveal,
} from '../../shared/runtime-ipc'
import {
  filesKeptWithRoster,
  type KeptFileRow,
  type KeptFilesAsked,
  type KeptFilesPaged,
  type ResourceRow,
  type SessionStore,
  type WorkRow,
} from '../db/session-store'
import {
  type WindowReadQuery,
  type WindowReadResult,
  type WindowStoreReader,
  type ResourceToKeep,
  type KeptResources,
  WindowReadUnavailable,
} from '../database/index'
import {
  MOST_BYTES_A_WINDOW_DRAWS,
  MOST_PIXELS_A_WINDOW_DRAWS,
  keptFilePath,
  keptFileToShow,
  keptPictureOrPdf,
  keptTextForAPerson,
  refuseResource,
  resourceBytes,
  type ResourceRefusal,
  keepResource,
  unkeepResources,
  resolveResource,
  readOfferedFile,
  sha256Hex,
  type OfferedFile,
  type OfferedFileBytes,
} from '../resources/resources'
import { resourceTitle, resourceTitleBeforeFrontMatter } from '../resources/resource-title'
import type { ReplyRefusal } from './reply-rails'
import { newResourceId } from '../ids'
import { keepPlainSendFile, type SendOverflow } from './send-overflow'
import {
  inFoundOrder,
  wordsOutsideTheText,
  wordsInTheText,
  type FindFilesAsked,
  type FoundFile,
  type FoundFiles,
  type TextHolds,
} from './kept-file-search'

/** Bytes to keep, under the folder and the name a row names them by. */
export interface BytesToKeep {
  readonly bytes: Buffer
  readonly sha256: string
  readonly name: string
}

interface KeptFilesDeps {
  readonly store: Pick<
    SessionStore,
    | 'resource'
    | 'agentIdentities'
    | 'keptFilesBefore'
    | 'keptFilesNewestFirst'
    | 'keptPosition'
    | 'untitledResources'
    | 'titleResource'
    | 'titledResources'
    | 'retitleResource'
    | 'conversationBinding'
    | 'filesKept'
    | 'recordedOne'
  >
  resourcesRoot?(): string
  windowReader?: WindowStoreReader
  revealPath?(path: string): void
}

interface KeptFilesOperations {
  theIdsItStandsFor(id: string): readonly string[]
  pieceNamed(spelled: string): WorkRow | null
  keptFileOf(row: KeptFileRow, roster: readonly AgentIdentity[] | null): KeptFile
  now(): number
  isClosed(): boolean
  theWorldMoved(kind: 'work'): void
  handBackTheMainProcess(): Promise<void>
}

/** Rows read per search page; the main process is handed back between pages. */
const FILES_SEARCHED_AT_ONCE = 100

/** Text bytes a search reads before handing the main process back. */
const TEXT_READ_AT_ONCE = 2_097_152

/** Rows read per page by titleTheOlderFiles. */
const FILES_TITLED_AT_ONCE = 50

/** Files kept before this time may hold a title from the older heading-only reader. */
const FRONT_MATTER_READ_EVERYWHERE_SINCE = Date.UTC(2026, 9, 11)

/** A send's overflow file, as the resource it is kept as, under an id minted now. */
export function anOverflowToKeep(
  piece: string,
  { file: { name, title, sha256, bytes } }: SendOverflow,
  sender: string,
  role: ResourceRole = 'made',
): ResourceToKeep {
  return {
    resource: newResourceId(),
    piece,
    role,
    name,
    title,
    summary: null,
    sha256,
    bytes,
    addedBy: sender,
  }
}

/** The files a conversation hands over, in order, as resources under ids minted now. */
export function madeFilesToKeep(
  piece: string,
  files: readonly (OfferedFile & { readonly title: string })[],
  addedBy: string,
): ResourceToKeep[] {
  return files.map((file) => ({
    resource: newResourceId(),
    piece,
    role: 'made',
    title: file.title,
    summary: null,
    name: file.name,
    sha256: file.sha256,
    bytes: file.bytes.length,
    addedBy,
  }))
}

/** What one write of a piece's files kept: the files' rows, then each overflow's row or null. */
export interface KeptForAPiece {
  rows: readonly ResourceRow[]
  overflowRow: ResourceRow | null
  doneOverflowRow: ResourceRow | null
  closeOverflowRow: ResourceRow | null
}

export class KeptFiles {
  constructor(
    private readonly deps: KeptFilesDeps,
    private readonly operations: KeptFilesOperations,
    private readonly resources: KeptResources,
  ) {}

  private positionOf(cursor: string): number | null {
    const [, id, position] = /^(.+)@(\d+)$/.exec(cursor) ?? []
    return position === undefined || id === undefined
      ? this.deps.store.keptPosition(cursor)
      : Number(position)
  }

  /**
   * `find_files`: the caller's tree or everywhere, newest first; with words, files holding every
   * word in their title, name, maker, piece or text. A search is bounded by MOST_FILES_SEARCHED,
   * FILES_FOUND_LISTED and MOST_TEXT_SEARCHED; goOnFrom names where to resume. A text file
   * that cannot be read is matched on its other fields and counted in textUnread.
   */
  async findKeptFiles(asAgent: string, asked: FindFilesAsked): Promise<FoundFiles> {
    // The cursor carries the position (`res_…@12`), so the next page is placed even when that
    // file is gone; a bare id is placed by its row.
    const stoppedAt = asked.olderThan === null ? null : this.positionOf(asked.olderThan)
    if (asked.olderThan !== null && stoppedAt === null) {
      return { ok: false, reason: 'older-than-names-no-file' }
    }
    const scope: KeptFilesPaged =
      asked.where === 'everywhere'
        ? { scope: 'everywhere' }
        : { scope: 'tree', holder: asAgent, givers: this.operations.theIdsItStandsFor(asAgent) }
    const roster = this.deps.store.agentIdentities()
    // ⚑ The position comes from the row as it was read, never looked up again by id: the main
    // process is handed back between pages, and the file may be gone by then.
    const positions = new Map<string, number>()
    /** What is left after `last`, capped at OLDER_FILES_COUNTED. */
    const leftAfter = (
      last: KeptFileRow | undefined,
    ): Pick<FoundFiles & { ok: true }, 'older' | 'goOnFrom'> => {
      const position = last === undefined ? null : (positions.get(last.resource.resource) ?? null)
      const older =
        position === null
          ? 0
          : this.deps.store.keptFilesBefore(scope, position, OLDER_FILES_COUNTED)
      return {
        older,
        goOnFrom: older > 0 && last !== undefined ? `${last.resource.resource}@${position}` : null,
      }
    }

    if (asked.words.length === 0) {
      const page = this.deps.store.keptFilesNewestFirst(scope, {
        olderThan: stoppedAt,
        limit: FILES_FOUND_LISTED,
      })
      for (const [id, at] of page.positions) positions.set(id, at)
      return {
        ok: true,
        files: page.rows.map((row) => ({
          file: this.operations.keptFileOf(row, roster),
          foundIn: [],
          excerpt: null,
        })),
        looked: page.rows.length,
        ...leftAfter(page.rows.at(-1)),
        textUnread: 0,
        readAt: this.operations.now(),
      }
    }

    const root = this.deps.resourcesRoot?.()
    /** Per kept copy (hash and name): which words its text holds, or null when unreadable. */
    const texts = new Map<string, TextHolds | null>()
    const files: FoundFile[] = []
    let looked = 0
    let textRead = 0
    let sinceHandedBack = 0
    let textUnread = 0
    let last: KeptFileRow | undefined
    let cursor = stoppedAt
    const enough = (): boolean =>
      looked >= MOST_FILES_SEARCHED || files.length >= FILES_FOUND_LISTED
    search: while (!enough()) {
      const page = this.deps.store.keptFilesNewestFirst(scope, {
        olderThan: cursor,
        limit: FILES_SEARCHED_AT_ONCE,
      })
      if (page.through === null) break
      for (const [id, at] of page.positions) positions.set(id, at)
      for (const row of page.rows) {
        if (enough()) break search
        const file = this.operations.keptFileOf(row, roster)
        const isText = file.form === 'markdown' || file.form === 'page'
        const copy = `${row.resource.sha256}/${row.resource.name}`
        const unread = isText && !texts.has(copy)
        // A text file that would pass the bound is left for the next call, unless it is the
        // first, so each call makes progress.
        if (unread && looked > 0 && textRead + row.resource.bytes > MOST_TEXT_SEARCHED) {
          break search
        }
        looked += 1
        last = row
        const outside = wordsOutsideTheText(file, asked.words)
        if (outside.missing.length === 0) {
          files.push({ file, foundIn: inFoundOrder(outside.foundIn), excerpt: null })
          continue
        }
        if (!isText) continue
        if (unread) {
          const read = root === undefined ? null : resourceBytes(root, row.resource)
          texts.set(
            copy,
            read?.ok === true && read.content.as !== 'file'
              ? wordsInTheText(read.content.text, asked.words)
              : null,
          )
          textRead += row.resource.bytes
          sinceHandedBack += row.resource.bytes
        }
        const inText = texts.get(copy) ?? null
        if (inText === null) {
          textUnread += 1
        } else if (outside.missing.every((word) => inText.holds.has(word))) {
          files.push({
            file,
            foundIn: inFoundOrder(new Set([...outside.foundIn, 'text'])),
            excerpt: inText.around.get(outside.missing[0] ?? '') ?? null,
          })
        }
        if (sinceHandedBack >= TEXT_READ_AT_ONCE) {
          sinceHandedBack = 0
          await this.operations.handBackTheMainProcess()
        }
      }
      // ⚑ **From the last row the page READ**, named or not, so a page whose every row could not be
      // named still moves the search on.
      cursor = page.through
      await this.operations.handBackTheMainProcess()
    }
    return {
      ok: true,
      files,
      looked,
      ...leftAfter(last),
      textUnread,
      readAt: this.operations.now(),
    }
  }

  /**
   * Titles untitled rows: Markdown and pages from their bytes (resourceTitle), anything else or
   * an unreadable file by its name; stops on quit, an empty page, or a page that titles nothing.
   * Then re-titles Markdown and pages whose title is the name, or for Markdown what
   * resourceTitleBeforeFrontMatter gives. Windows are told at most once, at the end.
   */
  async titleTheOlderFiles(): Promise<{ titled: number; retitled: number }> {
    const root = this.deps.resourcesRoot?.()
    if (root === undefined) return { titled: 0, retitled: 0 }
    let titled = 0
    await this.operations.handBackTheMainProcess()
    for (;;) {
      if (this.operations.isClosed()) break
      const page = this.deps.store.untitledResources(FILES_TITLED_AT_ONCE)
      let titledNow = 0
      for (const row of page) {
        if (this.operations.isClosed()) break
        const form = formOfName(row.name)
        const read = form === 'markdown' || form === 'page' ? resourceBytes(root, row) : null
        const title =
          read !== null && read.ok
            ? resourceTitle({ name: row.name, form: read.form, bytes: read.bytes })
            : row.name
        if (this.deps.store.titleResource(row.resource, title)) titledNow += 1
        await this.operations.handBackTheMainProcess()
      }
      titled += titledNow
      if (page.length === 0 || titledNow === 0) break
    }
    let retitled = 0
    let after = 0
    for (;;) {
      if (this.operations.isClosed()) break
      const page = this.deps.store.titledResources(
        after,
        FILES_TITLED_AT_ONCE,
        FRONT_MATTER_READ_EVERYWHERE_SINCE,
      )
      for (const { at, row } of page) {
        if (this.operations.isClosed()) break
        after = at
        const was = row.title
        const form = formOfName(row.name)
        if (was === null || (form !== 'markdown' && form !== 'page')) continue
        // A page's title reader did not change, so only a page titled by its name can be re-titled.
        if (form === 'page' && was !== row.name) continue
        const read = resourceBytes(root, row)
        if (read.ok) {
          const file = { name: row.name, form: read.form, bytes: read.bytes }
          const title = resourceTitle(file)
          if (
            title !== was &&
            (was === row.name || was === resourceTitleBeforeFrontMatter(file)) &&
            this.deps.store.retitleResource(row.resource, was, title)
          ) {
            retitled += 1
          }
        }
        await this.operations.handBackTheMainProcess()
      }
      if (page.length < FILES_TITLED_AT_ONCE) break
    }
    if (titled + retitled > 0 && !this.operations.isClosed()) this.operations.theWorldMoved('work')
    return { titled, retitled }
  }

  /**
   * `read_document`: any agent may read any resource; resourceBytes keeps the read inside the
   * resources tree.
   */
  readResource(
    resourceId: string,
  ):
    | { ok: true; resource: ResourceRow; form: DocumentForm; content: DocumentContent }
    | { ok: false; refusal: ResourceRefusal } {
    const root = this.deps.resourcesRoot?.()
    if (root === undefined) {
      return { ok: false, refusal: refuseResource('resource-store-unavailable') }
    }
    const row = this.deps.store.resource(resourceId)
    if (row === null) {
      return { ok: false, refusal: refuseResource('no-such-resource', { resource: resourceId }) }
    }
    const read = resourceBytes(root, row)
    if (!read.ok) return { ok: false, refusal: read.refusal }
    // Inline text or an actual kept path; raw Buffers stay off the tool wire.
    return { ok: true, resource: row, form: read.form, content: read.content }
  }

  /**
   * The person's door: the same reader as readResource, answering with ResourceReading's
   * reasons. `unreadable` covers both missing and unreadable bytes.
   */
  readResourceForAPerson(resourceId: string): ResourceReading {
    const root = this.deps.resourcesRoot?.()
    if (root === undefined) return { ok: false, reason: 'no-store' }
    const row = this.deps.store.resource(resourceId)
    if (row === null) return { ok: false, reason: 'no-such-resource' }
    const read = keptTextForAPerson(root, row)
    if (!read.ok) return { ok: false, reason: 'unreadable' }
    return {
      ok: true,
      resourceId: row.resource,
      name: row.name,
      path: keptFilePath(root, row),
      form: read.form,
      text: read.text,
      bytes: read.bytes,
    }
  }

  /**
   * Bytes of a kept picture or PDF for a window; keptPictureOrPdf reads them inside the
   * resources tree and checks type and pixel count.
   */
  drawResourceForAPerson(resourceId: string): ResourceDrawing {
    const found = this.keptForAPerson(resourceId)
    if (!('row' in found)) return found
    const kept = keptPictureOrPdf(found.root, found.row)
    if (!kept.ok) {
      if (kept.reason === 'too-large') {
        return {
          ok: false,
          reason: 'too-large',
          bytes: found.row.bytes,
          mostBytes: MOST_BYTES_A_WINDOW_DRAWS,
        }
      }
      if (kept.reason === 'too-many-pixels') {
        return { ...kept, mostPixels: MOST_PIXELS_A_WINDOW_DRAWS }
      }
      return { ok: false, reason: kept.reason }
    }
    const { resource, name } = found.row
    return { ok: true, resourceId: resource, name, drawnAs: kept.drawnAs, bytes: kept.bytes }
  }

  /** Shows a kept file in the file manager; keptFileToShow places it inside the resources tree. */
  revealResource(resourceId: string): ResourceReveal {
    const found = this.keptForAPerson(resourceId)
    if (!('row' in found)) return found
    const kept = keptFileToShow(found.root, found.row)
    if (!kept.ok) return { ok: false, reason: kept.reason }
    this.deps.revealPath?.(kept.path)
    return { ok: true }
  }

  private keptForAPerson(
    resourceId: string,
  ):
    | { readonly root: string; readonly row: ResourceRow }
    | { readonly ok: false; readonly reason: 'no-store' | 'no-such-resource' } {
    const root = this.deps.resourcesRoot?.()
    const row = root === undefined ? undefined : this.deps.store.resource(resourceId)
    if (root === undefined || row === undefined) return { ok: false, reason: 'no-store' }
    return row === null ? { ok: false, reason: 'no-such-resource' } : { root, row }
  }

  /**
   * An unknown conversation or piece answers its own reason, not an empty list. A tree includes
   * the gives of the conversations it stands for; the conversation scope does not.
   */
  filesKept(asked: FilesKeptScope): FilesKept {
    let conversation: string | null = null
    let scope: () => KeptFilesAsked
    if (asked.scope === 'piece') {
      const row = this.operations.pieceNamed(asked.piece)
      if (row === null) return { ok: false, reason: 'no-piece-by-that-name' }
      scope = () => ({ scope: 'piece', piece: row.piece })
    } else {
      const { conversation: holder } = asked
      conversation = holder
      scope =
        asked.scope === 'tree'
          ? () => ({ scope: 'tree', holder, givers: this.operations.theIdsItStandsFor(holder) })
          : () => ({ scope: 'conversation', conversation: holder })
    }
    const read = filesKeptWithRoster(this.deps.store, conversation, scope)
    if (read === null) return { ok: false, reason: 'no-such-conversation' }
    return { ok: true, files: read.rows.map((row) => this.operations.keptFileOf(row, read.roster)) }
  }

  /**
   * Reads both Files lists from the worker, with no fallback to a main-process read. The
   * revision is taken before the read, so a commit landing during it changes the next one.
   */
  async filesKeptForWindow(
    conversation: string,
    asOf: { readonly since: string | undefined; readonly revision: () => string | null },
    read: (
      query: Extract<WindowReadQuery, { kind: 'files' }>,
    ) => Promise<Extract<WindowReadResult, { kind: 'files' }>>,
  ): Promise<FilesKeptForWindow> {
    if (this.deps.store.conversationBinding(conversation) === null)
      return { ok: false, reason: 'no-such-conversation' }
    if (this.deps.windowReader === undefined || this.operations.isClosed())
      throw new WindowReadUnavailable()
    const givers = [...this.operations.theIdsItStandsFor(conversation)]
    const files = asOf.revision()
    const revision =
      files === null
        ? null
        : `${files}:${createHash('sha256').update(givers.join('\n')).digest('base64url')}`
    if (revision !== null && revision === asOf.since) return { ok: true, unchanged: true, revision }
    const result = await read({ kind: 'files', sessionId: conversation, givers })
    if (this.operations.isClosed()) throw new WindowReadUnavailable()
    return {
      ok: true,
      files: result.tree.map((row) => this.operations.keptFileOf(row, result.roster)),
      added: result.added.map((row) => this.operations.keptFileOf(row, result.roster)),
      ...(revision === null ? {} : { revision }),
    }
  }

  async keepOverflow(
    piece: string,
    overflow: SendOverflow,
    sender: string,
    at: number,
    role: ResourceRole = 'made',
  ): Promise<ResourceRow> {
    const [row] = await this.resources.keepResources(
      [anOverflowToKeep(piece, overflow, sender, role)],
      at,
    )
    return row!
  }

  /**
   * A piece's files and its spilled long texts, kept in one write: the files first, under `role`,
   * then each overflow that is there, in order. Each overflow slot gets its own row back, or null
   * where none was given.
   */
  async keepForAPiece(
    piece: string,
    role: ResourceRole,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
    overflows: readonly ({ overflow: SendOverflow; role: ResourceRole } | null)[],
  ): Promise<KeptForAPiece> {
    const named = overflows.map((one) =>
      one === null ? null : anOverflowToKeep(piece, one.overflow, addedBy, one.role),
    )
    const written = await this.resources.keepResources(
      [
        ...madeFilesToKeep(piece, files, addedBy).map((one) => ({ ...one, role })),
        ...named.filter((one) => one !== null),
      ],
      at,
    )
    let next = files.length
    const [overflowRow, doneOverflowRow, closeOverflowRow] = named.map((one) =>
      one === null ? null : (written[next++] ?? null),
    )
    return {
      rows: written.slice(0, files.length),
      overflowRow: overflowRow ?? null,
      doneOverflowRow: doneOverflowRow ?? null,
      closeOverflowRow: closeOverflowRow ?? null,
    }
  }

  recordMadeFiles(
    piece: string,
    files: readonly (OfferedFile & { readonly title: string })[],
    addedBy: string,
    at: number,
  ): Promise<readonly ResourceRow[]> {
    return this.resources.keepResources(madeFilesToKeep(piece, files, addedBy), at)
  }

  /**
   * The files a give hands over, kept again in the step that writes their rows: a delete's cleanup
   * while the give waited found no row naming them, so it may have removed them. Bytes still there
   * are only compared. One that can't be kept throws, so its row is never written over nothing.
   */
  keepAgain(files: readonly BytesToKeep[]): void {
    if (files.length === 0) return
    const root = this.deps.resourcesRoot?.()
    const made: BytesToKeep[] = []
    for (const file of files) {
      const kept = root === undefined ? null : keepResource(root, file)
      if (kept?.ok !== true) {
        // Only what this call wrote again goes: a file that was there stays for the rows naming it.
        if (root !== undefined) unkeepResources(root, made)
        throw new Error(`a file it hands over could not be kept: ${file.name}`)
      }
      if (kept.created) made.push(file)
    }
  }

  /**
   * Reads and checks every file before keeping any. Relative paths resolve against the
   * conversation's recorded folder; without that row the call refuses as resource-unreadable.
   * Synchronous, so a give can call it in one stretch. Each file is titled from its bytes.
   */
  keptFor<T extends ReplyRefusal = never>(
    conversation: string,
    spelled: readonly string[],
    admitFiles?: (files: readonly OfferedFile[]) => T | null,
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal | T } {
    if (spelled.length === 0) return { ok: true, files: [] }
    const offered = this.filesForKeeping(conversation, spelled)
    if (!offered.ok) return offered
    const { root } = offered
    const files = offered.files.map((file) => ({ ...file, sha256: sha256Hex(file.bytes) }))
    const refused = admitFiles?.(files)
    if (refused != null) return { ok: false, refusal: refused }
    const made: BytesToKeep[] = []
    for (const [index, file] of files.entries()) {
      const kept = keepResource(root, file)
      if (!kept.ok) {
        unkeepResources(root, made)
        return {
          ok: false,
          refusal: refuseResource('resource-could-not-be-kept', {
            problem: kept.problem,
            path: spelled[index],
          }),
        }
      }
      if (kept.created) made.push(file)
    }
    return { ok: true, files: files.map((file) => ({ ...file, title: resourceTitle(file) })) }
  }

  filesForKeeping(conversation: string, spelled: readonly string[]) {
    const root = this.deps.resourcesRoot?.()
    if (root === undefined) {
      return { ok: false, refusal: refuseResource('resource-store-unavailable') } as const
    }
    const folder = this.deps.store.recordedOne(conversation)?.cwd ?? null
    const offered = this.readFilesOfferedIn(folder, spelled)
    return offered.ok ? { ...offered, root } : offered
  }

  private readFilesOfferedIn(
    folder: string | null,
    spelled: readonly string[],
  ):
    | { readonly ok: true; readonly files: readonly OfferedFileBytes[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal } {
    const files: OfferedFileBytes[] = []
    for (const path of spelled) {
      if (folder === null)
        return { ok: false, refusal: refuseResource('resource-unreadable', { path }) }
      const placed = resolveResource(folder, path)
      if (!placed.ok) return placed
      const read = readOfferedFile(placed.realPath)
      if (!read.ok) return read
      files.push(read)
    }
    return { ok: true, files }
  }

  keepFilesForSend(
    conversation: string,
    spelled: readonly string[],
  ):
    | { readonly ok: true; readonly files: readonly (OfferedFile & { readonly title: string })[] }
    | { readonly ok: false; readonly refusal: ResourceRefusal } {
    if (spelled.length === 0) return { ok: true, files: [] }
    const offered = this.filesForKeeping(conversation, spelled)
    if (!offered.ok) return offered
    const { root } = offered
    const files: (OfferedFile & { readonly title: string })[] = []
    const made: { readonly sha256: string; readonly name: string }[] = []
    for (const file of offered.files) {
      const kept = keepPlainSendFile(root, file.name, file.bytes)
      if (!kept.ok) {
        unkeepResources(root, made)
        return kept
      }
      if (kept.created) made.push({ sha256: kept.sha256, name: file.name })
      files.push({ ...file, sha256: kept.sha256, title: resourceTitle(file) })
    }
    return { ok: true, files }
  }
}
