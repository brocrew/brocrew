import { realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, posix, relative, resolve, sep } from 'node:path'
import { setTimeout as after } from 'node:timers/promises'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { formOfName, hasPreview } from '../../shared/documents'
import { libraryMatches, libraryWords } from '../../shared/files-library'
import type {
  DocumentNow,
  DocumentOpened,
  DocumentOpens,
  DocumentShownEvent,
  PersonDocument,
  PersonDocumentForm,
} from '../../shared/person-documents'
import type { ResourceDrawing, ResourceReading, ResourceReveal } from '../../shared/runtime-ipc'
import type { SessionStore } from '../db/session-store'
import { aMoment } from '../asked-twice'
import {
  documentsHere,
  isStanding,
  type DocumentPlace,
  type Looked,
  type Standing,
} from '../documents-here'
import { expandHome } from '../expand-home'
import { newDocumentId } from '../ids'
import { openMessagePath, THIS_COMPUTER } from '../message-paths'
import { resourceTitle } from '../resources/resource-title'
import type { ShownLately } from './what-this-app-adds-to-a-turn'
import {
  MAX_TEXT_RESOURCE_BYTES,
  MOST_BYTES_A_WINDOW_DRAWS,
  MOST_PIXELS_A_WINDOW_DRAWS,
  pictureOrPdfOf,
  previewOf,
} from '../resources/resources'
import { isAddress, linkOf } from './links-for-a-person'

type PersonDocumentStore = ReturnType<SessionStore['personDocuments']>
type DocumentRow = ReturnType<PersonDocumentStore['all']>[number]

/** A server documents are on: the same host may stand behind more than one connection. */
export interface DocumentServer {
  readonly host: string
  readonly name: string
  readonly files: DocumentPlace
}

interface DocumentsOver {
  store(): PersonDocumentStore
  /** A shown file can still use an enabled connection to the same SSH address. */
  server(connection: string, shownFile?: boolean): DocumentServer | null
  /** Where a conversation works: its folder if it has one, and its connection when that is a server's. */
  worksIn(conversation: string): { readonly cwd: string; readonly server: string | null }
  /** How much has happened in the conversations open on this server. */
  eventsOn(host: string): number
  /** Every id a conversation has gone by. */
  idsOf(conversation: string): readonly string[]
  /** The conversation an id names now; null once it was deleted. */
  conversationNow(id: string): string | null
  /** Writes into a conversation, where it is now. */
  tell(conversation: string, event: DocumentShownEvent): void
  now(): number
  changed(): void
  reveal(path: string): void
  /** Opens a file in its own app; answers with why it did not, or nothing. */
  open(path: string): Promise<string>
}

/** A row whose place can be asked, on this computer or on a server. */
type Placed = DocumentRow & { readonly server: DocumentServer | null }

export type DocumentWasShown =
  | { readonly did: 'added' | 'again'; readonly title: string }
  | { readonly did: 'not-shown'; readonly why: string }

export interface DocumentFound {
  readonly title: string
  readonly about: string | null
  readonly path: string
  /** The machine it is on, when that is not the one who asked works on; null for this computer. */
  readonly elsewhere?: string | null
  /** The conversation that showed it last, and when; null once every one that did is deleted. */
  readonly shown: { readonly by: string; readonly at: number } | null
}

type ItsPlace = Pick<Placed, 'path' | 'server'>

const placeKey = ({ path, server }: ItsPlace): string => `${server?.host ?? ''}\n${path}`

interface DocumentShows {
  readonly lastDocument: string
  readonly by: { conversation: string; at: number }[]
  firstShownAt?: number
  changedShownAt?: number
}

/** The last part of its path; a disk's own folder has none, and goes by its path. */
const nameOf = ({ path, server }: ItsPlace): string =>
  (server === null ? basename : posix.basename)(path) || path

/** A folder's path ends with a separator. */
const isFolder = ({ path, server }: ItsPlace): boolean => path.endsWith(server === null ? sep : '/')

/** A Mac's program is a folder, and stands as the file a person takes it for. */
const PROGRAM = /\.app$/i

/** What a document is by its place, and what a press on it does. */
function whatItIs(place: ItsPlace) {
  const name = nameOf(place)
  const form: PersonDocumentForm =
    isFolder(place) && !PROGRAM.test(name) ? 'folder' : formOfName(name)
  const opens: DocumentOpens =
    form !== 'folder' && hasPreview(name) ? 'preview' : place.server === null ? 'folder' : 'nowhere'
  return { name, path: place.path, form, opens, server: place.server?.name ?? null }
}

const MOST_SHOWN_LATELY = 3
const LATELY_WAITS_MS = 300

/**
 * From one server. Each file of a page there comes by a connection of its own, and an ssh server
 * turns new ones away while about ten are still signing in.
 */
const MOST_FETCHED_AT_ONCE = 6

/**
 * How soon a server is asked again whether an open file changed: soon once something happened in a
 * conversation there, else seldom, for a change that came another way.
 */
const ASKED_AFTER_EVENTS_MS = 5_000
const ASKED_AT_REST_MS = 60_000

/** How a file stands: one that was written again stands otherwise. */
const standsAs = ({ updatedAt, bytes }: Standing): string => `${updatedAt}:${bytes}`

/** A path as an agent in this folder writes it: from the folder when it is in there, else whole. */
function fromIts(cwd: string, place: ItsPlace): string {
  const inside = (place.server === null ? relative : posix.relative)(cwd, place.path)
  if (cwd === '' || inside === '' || /^\.\.([\\/]|$)/.test(inside) || isAbsolute(inside))
    return place.path
  return isFolder(place) ? inside + place.path.at(-1)! : inside
}

/** Why a file that was looked at can't be read. */
const notRead = ({ server }: ItsPlace, looked: Exclude<Looked, Standing>) =>
  ({
    ok: false,
    reason: looked === 'gone' ? 'gone' : server === null ? 'unreadable' : 'not-readable-there',
  }) as const

const filesOf = (server: DocumentServer | null): DocumentPlace => server?.files ?? documentsHere

/**
 * The person's Files: documents agents put there. A place is kept for each and nothing of the file,
 * so whoever lists or opens one reads what stands there now.
 */
export class PersonDocuments {
  constructor(private readonly over: DocumentsOver) {}

  /** Every document that can be asked for, grouped by the file it names, oldest first. */
  private placed(): Map<string, Placed[]> {
    const files = new Map<string, Placed[]>()
    const servers = new Map<string, DocumentServer | null>()
    for (const row of this.over.store().all()) {
      let server: DocumentServer | null = null
      if (row.connection !== null) {
        const cached = servers.get(row.connection)
        server = cached === undefined ? this.over.server(row.connection, true) : cached
        if (cached === undefined) servers.set(row.connection, server)
        if (server === null) continue
      }
      const placed = { ...row, server }
      const key = placeKey(placed)
      const history = files.get(key)
      if (history === undefined) files.set(key, [placed])
      else history.push(placed)
    }
    return files
  }

  /** Older builds could give the same file a second id after its first connection was removed. */
  private described(files: readonly Placed[][]) {
    const aliases = new Map<string, string>()
    for (const history of files) {
      for (let i = 1; i < history.length; i++) aliases.set(history[i]!.id, history[0]!.id)
    }
    const shown = this.whoShowed(aliases)
    const rows: Placed[] = []
    for (const history of files) {
      const first = history[0]!
      const lastId = shown.get(first.id)?.lastDocument
      const last = history.length > 1 ? history.find((row) => row.id === lastId) : undefined
      rows.push(last === undefined ? first : { ...first, title: last.title, about: last.about })
    }
    return { rows, shown }
  }

  /** Those whose file is there, with what it is now. One on a server is not asked for: `null`. */
  private async standing(
    rows: readonly Placed[],
  ): Promise<{ readonly row: Placed; readonly now: Looked | null }[]> {
    const here = rows.filter((row) => row.server === null)
    const looked = await documentsHere.look(here.map((row) => row.path))
    const now = new Map(here.map((row, at) => [row.id, looked[at]!]))
    return rows
      .map((row) => ({ row, now: now.get(row.id) ?? null }))
      .filter(({ row, now }) => {
        if (now === null || now === 'gone' || 'why' in now) return now !== 'gone'
        // A folder where a file was shown is not that file.
        return isFolder({ path: now.path, server: null }) === isFolder(row)
      })
  }

  private lists = 0
  /** The files that stood there when they were last listed, each with the last list that found it. */
  private readonly stood = new Map<string, number>()

  /** Those that stand there. One that has just left may only be written anew, and is asked twice. */
  private async listed(rows: readonly Placed[]) {
    const mine = ++this.lists
    const find = async (asked: readonly Placed[]) => {
      const there = await this.standing(asked)
      for (const { row } of there)
        this.stood.set(row.id, Math.max(mine, this.stood.get(row.id) ?? mine))
      return there
    }
    const there = await find(rows)
    const ids = new Set(there.map(({ row }) => row.id))
    const left = rows.filter(({ id }) => this.stood.has(id) && !ids.has(id))
    if (left.length === 0) return there
    await aMoment()
    const back = await find(left)
    // One that a later list has found meanwhile stood there after this one missed it.
    for (const { id } of left)
      if (this.stood.get(id)! <= mine && !back.some(({ row }) => row.id === id))
        this.stood.delete(id)
    return [...there, ...back]
  }

  /** The documents of the workspace, last changed first. */
  async list(): Promise<PersonDocument[]> {
    const { rows, shown } = this.described([...this.placed().values()])
    const listed = (await this.listed(rows)).map(({ row, now }) => {
      const updatedAt = now !== null && isStanding(now) ? now.updatedAt : null
      const { by = [], firstShownAt, changedShownAt } = shown.get(row.id) ?? {}
      const said: PersonDocument = {
        id: row.id,
        title: row.title,
        about: row.about,
        ...whatItIs(row),
        updatedAt,
        conversations: by.map(({ conversation }) => conversation),
        shownAt: by[0]?.at ?? row.addedAt,
        ...(firstShownAt === undefined ? {} : { firstShownAt }),
        ...(changedShownAt === undefined ? {} : { changedShownAt }),
      }
      return { said, at: updatedAt ?? row.addedAt }
    })
    return listed.sort((one, other) => other.at - one.at).map(({ said }) => said)
  }

  /** Each document's latest meaningful show and the conversations that showed it, last first. */
  private whoShowed(aliases: ReadonlyMap<string, string>): ReadonlyMap<string, DocumentShows> {
    const shown = new Map<string, DocumentShows>()
    const resolved = new Map<string, string | null>()
    for (const { document, conversation: id, at, firstShownAt, changedShownAt } of this.over
      .store()
      .shown()) {
      const first = aliases.get(document) ?? document
      const found = shown.get(first) ?? { by: [], lastDocument: document }
      shown.set(first, found)
      if (firstShownAt !== null && firstShownAt < (found.firstShownAt ?? Infinity))
        found.firstShownAt = firstShownAt
      if (changedShownAt !== null && changedShownAt > (found.changedShownAt ?? -Infinity))
        found.changedShownAt = changedShownAt
      let conversation = resolved.get(id)
      if (conversation === undefined) {
        conversation = this.over.conversationNow(id)
        resolved.set(id, conversation)
      }
      if (conversation === null) continue
      if (!found.by.some((one) => one.conversation === conversation))
        found.by.push({ conversation, at })
    }
    return shown
  }

  /**
   * Shows the person a file, a folder or a web address in a conversation. A file or folder joins
   * their Files the first time. A title or a purpose given again takes the place of the one it had.
   */
  async show(
    conversation: string,
    spelled: string,
    {
      title,
      about,
      words,
    }: { readonly title?: string; readonly about?: string; readonly words?: string } = {},
  ): Promise<DocumentWasShown> {
    const notShown = (why: string): DocumentWasShown => ({ did: 'not-shown', why })
    const place = this.over.worksIn(conversation)
    if (isAddress(spelled)) {
      const link = linkOf(spelled, place.server !== null)
      if ('why' in link) return notShown(link.why)
      const before = this.over.store().link(link.path)
      const itsTitle = title ?? before?.title ?? link.path
      const purpose = about ?? before?.about
      this.over.tell(conversation, {
        type: 'document_shown',
        document: null,
        title: itsTitle,
        ...(purpose == null ? {} : { about: purpose }),
        ...link,
        form: 'address',
        opens: 'browser',
        server: null,
        isNew: before === undefined,
        ...(words === undefined ? {} : { words }),
      })
      return { did: 'again', title: itsTitle }
    }
    const server = place.server === null ? null : this.over.server(place.server)
    if (place.server !== null && server === null)
      return notShown(
        'The server this conversation runs on was removed, so nothing on it can be shown.',
      )
    const given = server === null ? expandHome(spelled) : spelled
    const whole = server === null ? isAbsolute(given) : /^(\/|~\/)/.test(given)
    if (!whole && !place.cwd)
      return notShown('This conversation has no folder, so nothing was shown. Give the full path.')
    const path = whole ? given : (server === null ? resolve : posix.join)(place.cwd, given)
    const files = filesOf(server)
    let found: Looked | undefined
    try {
      ;[found] = await files.look([path])
    } catch {
      return notShown(
        'The server this conversation runs on cannot be reached just now, so nothing was shown. Make the same call again in a minute or two, and tell the person if it stays unreachable.',
      )
    }
    if (found === undefined || found === 'gone')
      return notShown(
        `There is nothing at ${path}, so nothing was shown. Save it first, or check the path.`,
      )
    if ('why' in found)
      return notShown(`${path} could not be read, so nothing was shown: ${found.why}`)
    const name = nameOf({ path: found.path, server })
    const known = this.at(found.path, server)
    const own = title ?? known?.title ?? (await this.titleIn(files, found.path, name))
    return this.recordShown(conversation, { path: found.path, server }, place.server, own, {
      title,
      about,
      words,
    })
  }

  /** A completed download belongs to this computer, even if its conversation works elsewhere. */
  async showCopiedFolder(conversation: string, path: string, words?: string): Promise<void> {
    const shown = { path: path.endsWith(sep) ? path : path + sep, server: null }
    this.recordShown(conversation, shown, null, basename(path), { about: words })
    await this.openFolderOrReveal(path, path)
  }

  private recordShown(
    conversation: string,
    shown: ItsPlace,
    connection: string | null,
    ownTitle: string,
    details: { title?: string | undefined; about?: string | undefined; words?: string | undefined },
  ): DocumentWasShown {
    // Nothing waits between looking for an existing record and writing the new one.
    const already = this.at(shown.path, shown.server)
    const title = details.title ?? already?.title ?? ownTitle
    const about = details.about ?? already?.about ?? null
    const store = this.over.store()
    const document = already?.id ?? newDocumentId()
    if (already === undefined)
      store.add({
        id: document,
        connection,
        path: shown.path,
        title,
        about,
        addedAt: this.over.now(),
      })
    else {
      const moved =
        already.connection !== null && this.over.server(already.connection) === null
          ? connection
          : null
      store.describe(document, title, about, moved)
    }
    this.over.tell(conversation, {
      type: 'document_shown',
      document,
      title,
      ...(about === null ? {} : { about }),
      ...whatItIs(shown),
      isNew: already === undefined,
      ...(details.words === undefined ? {} : { words: details.words }),
    })
    this.over.changed()
    return { did: already === undefined ? 'added' : 'again', title }
  }

  /** The document a file is, once it was shown. */
  private at(path: string, server: DocumentServer | null): Placed | undefined {
    const history = this.placed().get(placeKey({ path, server }))
    if (history === undefined || history.length === 1) return history?.[0]
    const described = this.described([history]).rows[0]!
    // Use the same record an older build would list, even when the show came through another route.
    const direct = history.find(
      (row) => row.connection !== null && this.over.server(row.connection) !== null,
    )
    return direct === undefined
      ? described
      : { ...direct, title: described.title, about: described.about }
  }

  /** The document's own title, or its file name. */
  private async titleIn(files: DocumentPlace, path: string, name: string): Promise<string> {
    const form = formOfName(name)
    if (form !== 'markdown' && form !== 'page') return name
    const read = await files.read(path, MAX_TEXT_RESOURCE_BYTES).catch(() => null)
    return read !== null && typeof read === 'object' && 'head' in read
      ? resourceTitle({ name, form, bytes: read.head })
      : name
  }

  /** The documents whose title or purpose holds every word, for one agent, last shown first. */
  async find(conversation: string, words: string): Promise<DocumentFound[]> {
    const server = this.over.worksIn(conversation).server
    const mine = server === null ? null : (this.over.server(server)?.host ?? null)
    const asked = libraryWords(words)
    const { rows, shown } = this.described([...this.placed().values()])
    const matches = rows.filter((row) => libraryMatches([row.title, row.about ?? ''], asked))
    const found = (await this.standing(matches)).map(({ row }) => {
      const last = shown.get(row.id)?.by[0]
      const one: DocumentFound = {
        title: row.title,
        about: row.about,
        path: row.path,
        ...((row.server?.host ?? null) === mine ? {} : { elsewhere: row.server?.name ?? null }),
        shown: last === undefined ? null : { by: last.conversation, at: last.at },
      }
      return { one, at: last?.at ?? row.addedAt }
    })
    return found.sort((one, other) => other.at - one.at).map(({ one }) => one)
  }

  /**
   * What a conversation showed last on the machine it works on, the latest first, for a reminder
   * to its agent. One that is gone from this computer is left out, unless the disk is slow to say
   * so: a turn waits for this. Undefined when it could not be read.
   */
  async lately(conversation: string): Promise<readonly ShownLately[] | undefined> {
    try {
      const { cwd, server } = this.over.worksIn(conversation)
      const host = server === null ? null : (this.over.server(server)?.host ?? null)
      const rows = this.over
        .store()
        .lately(this.over.idsOf(conversation))
        .flatMap((id) => this.one(id) ?? [])
        .filter((row) => (row.server?.host ?? null) === host)
      if (rows.length === 0) return []
      const there = await Promise.race([
        this.standing(rows).then((standing) => standing.map(({ row }) => row)),
        after(LATELY_WAITS_MS, rows, { ref: false }),
      ])
      return there
        .slice(0, MOST_SHOWN_LATELY)
        .map((row) => ({ title: row.title, about: row.about, path: fromIts(cwd, row) }))
    } catch (error) {
      console.warn(`what ${conversation} showed could not be read: ${errorMessage(error)}`)
      return undefined
    }
  }

  /** Files a person pressed by name in a message: read as the documents are, and in no list. */
  private readonly named = new Map<string, Placed>()

  /**
   * The id a window's panel reads a file of this computer by, or null for one it has no preview of or
   * that is too large for it. One that was shown goes by its own. What a link leads to is judged too.
   */
  async forThePanel(path: string, real: string): Promise<string | null> {
    const found = (await documentsHere.look([path]))[0]!
    if (!isStanding(found)) return null
    const place = { path: found.path, server: null }
    const { name, form, opens } = whatItIs(place)
    const drawn = form === 'image' || form === 'pdf'
    const most = drawn ? MOST_BYTES_A_WINDOW_DRAWS : MAX_TEXT_RESOURCE_BYTES
    if (opens !== 'preview' || !hasPreview(basename(real)) || found.bytes > most) return null
    const known =
      this.at(found.path, null) ?? [...this.named.values()].find((row) => row.path === found.path)
    if (known !== undefined) return known.id
    const id = newDocumentId()
    const addedAt = this.over.now()
    this.named.set(id, { ...place, id, connection: null, title: name, about: null, addedAt })
    return id
  }

  private one(id: string): Placed | null {
    const named = this.named.get(id)
    if (named !== undefined) return named
    const row = this.over.store().find(id)
    if (row === undefined) return null
    const server = row.connection === null ? null : this.over.server(row.connection, true)
    return row.connection !== null && server === null ? null : { ...row, server }
  }

  /** The file's first bytes now, or why there are none. */
  private async headOf(row: Placed, most: number) {
    let read: Awaited<ReturnType<DocumentPlace['read']>>
    try {
      read = await filesOf(row.server).read(row.path, most)
    } catch (error) {
      return { ok: false, reason: 'server-unavailable', why: errorMessage(error) } as const
    }
    if (!isStanding(read)) return notRead(row, read)
    return { ok: true, read } as const
  }

  /**
   * What was last heard of a file on a server, when, and how much had happened there by then.
   * `unsure`: it was missed for the first time, which one that is written anew is for a moment.
   */
  private readonly heard = new Map<
    string,
    { said: DocumentNow; at: number; events: number; unsure: boolean }
  >()

  /** How an open document stands now; of one on a server, mostly what was last heard. */
  async now(id: string): Promise<DocumentNow> {
    const row = this.one(id)
    const at = this.over.now()
    if (row === null) return { ok: false, reason: 'no-such-resource', at }
    if (row.server === null) return this.told(row, (await documentsHere.look([row.path]))[0]!, at)
    const events = this.over.eventsOn(row.server.host)
    const last = this.heard.get(id)
    if (last !== undefined) {
      const rests = events === last.events && !last.unsure
      if (at - last.at < (rests ? ASKED_AT_REST_MS : ASKED_AFTER_EVENTS_MS)) return last.said
    }
    const said = await row.server.files.look([row.path]).then(
      ([looked]) => this.told(row, looked!, at),
      () => ({ ok: false, reason: 'server-unavailable', at }) as const,
    )
    // Read again while it was looked at: what the read heard is newer.
    const newer = this.heard.get(id)
    if (newer !== undefined && newer !== last) return newer.said
    this.heard.set(id, { said, at, events, unsure: !said.ok && last?.said.ok !== false })
    return said
  }

  private told(row: Placed, looked: Looked, at: number): DocumentNow {
    if (!isStanding(looked)) return { ...notRead(row, looked), at }
    // A folder where the file was is not that file.
    if (isFolder({ path: looked.path, server: row.server }))
      return { ok: false, reason: 'gone', at }
    return { ok: true, as: standsAs(looked), at }
  }

  /** A document as it is now: its text, or what it is when it has none a window shows. */
  async read(id: string): Promise<ResourceReading> {
    const row = this.one(id)
    if (row === null) return { ok: false, reason: 'no-such-resource' }
    const name = nameOf(row)
    const form = formOfName(name)
    const hasText = form !== 'image' && form !== 'pdf'
    // Before the file is read, so nothing that happens meanwhile is missed.
    const before =
      row.server === null
        ? null
        : { at: this.over.now(), events: this.over.eventsOn(row.server.host) }
    const found = await this.headOf(row, hasText ? MAX_TEXT_RESOURCE_BYTES : 1)
    if (!found.ok) return found
    const { bytes, head } = found.read
    const text = hasText && bytes <= MAX_TEXT_RESOURCE_BYTES ? previewOf(head) : null
    const as = standsAs(found.read)
    const server = row.server === null ? {} : { server: row.server.name }
    if (before)
      this.heard.set(id, { said: { ok: true, as, at: before.at }, ...before, unsure: false })
    return { ok: true, resourceId: id, name, path: row.path, form, text, bytes, as, ...server }
  }

  /** A page itself, or a file where it is that it is drawn with: a picture, a style. */
  async beside(id: string, path: string): Promise<Buffer | null> {
    const row = this.one(id)
    if (row === null) return null
    const fetch = () => filesOf(row.server).read(path, MOST_BYTES_A_WINDOW_DRAWS)
    const read = await (row.server === null ? fetch() : this.fewAtOnce(row.server.host, fetch))
    const whole = typeof read === 'object' && 'head' in read && read.head.length === read.bytes
    return whole ? read.head : null
  }

  /** By server, what each of its places is busy with; the one taken longest ago is first. */
  private readonly places = new Map<string, Promise<void>[]>()

  private fewAtOnce<T>(host: string, fetch: () => Promise<T>): Promise<T> {
    const free = () => Array.from({ length: MOST_FETCHED_AT_ONCE }, () => Promise.resolve())
    const [first, ...others] = this.places.get(host) ?? free()
    const answer = first!.then(fetch)
    const over = answer.then(
      () => {},
      () => {},
    )
    this.places.set(host, [...others, over])
    return answer
  }

  /**
   * A press on a link in a page of this computer: another page opens in the browser, and any other
   * file as from a path in a message. True for a page on a server, which only the preview can show.
   */
  openBeside(id: string, path: string): boolean {
    const isPage = formOfName(basename(path)) === 'page'
    if (this.one(id)?.server !== null) return isPage
    void (isPage ? this.openPage(path) : openMessagePath(path, null, THIS_COMPUTER, this.over))
    return false
  }

  /** A picture or a PDF as it is now, for a window to draw. */
  async draw(id: string): Promise<ResourceDrawing> {
    const row = this.one(id)
    if (row === null) return { ok: false, reason: 'no-such-resource' }
    const name = nameOf(row)
    const form = formOfName(name)
    if (form !== 'image' && form !== 'pdf') return { ok: false, reason: 'not-a-picture-or-pdf' }
    const found = await this.headOf(row, MOST_BYTES_A_WINDOW_DRAWS)
    if (!found.ok) return found
    const { bytes, head } = found.read
    const mostBytes = MOST_BYTES_A_WINDOW_DRAWS
    if (bytes > mostBytes) return { ok: false, reason: 'too-large', bytes, mostBytes }
    const drawn = pictureOrPdfOf(form, head)
    if (drawn.ok) return { ...drawn, resourceId: id, name }
    if (drawn.reason === 'too-many-pixels')
      return { ...drawn, mostPixels: MOST_PIXELS_A_WINDOW_DRAWS }
    if (drawn.reason === 'too-large') return { ok: false, reason: 'too-large', bytes, mostBytes }
    return { ok: false, reason: drawn.reason }
  }

  /**
   * Shows a document of this computer in the file manager, and a folder open there. On a Mac a
   * folder with an ending may be a program or something one opens, so that one is shown like a file.
   * What a link leads to is what opens, so that is judged.
   */
  async reveal(id: string): Promise<ResourceReveal> {
    const row = this.one(id)
    if (row === null) return { ok: false, reason: 'no-such-resource' }
    if (row.server !== null) return { ok: false, reason: 'on-a-server' }
    if ((await this.standing([row])).length === 0) return { ok: false, reason: 'gone' }
    const real = isFolder(row) ? await realpath(row.path).catch(() => null) : null
    await this.openFolderOrReveal(row.path, real)
    return { ok: true }
  }

  private async openFolderOrReveal(path: string, folder: string | null): Promise<void> {
    if (
      folder === null ||
      extname(folder) !== '' ||
      (await this.over.open(folder.endsWith(sep) ? folder : folder + sep).catch(errorMessage)) !==
        ''
    )
      this.over.reveal(path)
  }

  /** Opens a page of this computer in the browser, and nothing else. */
  async open(id: string): Promise<DocumentOpened> {
    const row = this.one(id)
    if (row === null) return { ok: false, reason: 'gone' }
    if (whatItIs(row).form !== 'page') return { ok: false, reason: 'not-here' }
    if ((await this.standing([row])).length === 0) return { ok: false, reason: 'gone' }
    return this.openPage(row.path)
  }

  private async openPage(path: string): Promise<DocumentOpened> {
    // What a link leads to is what opens, so that is judged: a page's name may lead to a program.
    const real = await realpath(path).catch(() => null)
    if (real === null) return { ok: false, reason: 'gone' }
    if (formOfName(basename(real)) !== 'page') return { ok: false, reason: 'not-here' }
    const failed = await this.over.open(real).catch(errorMessage)
    return failed === '' ? { ok: true } : { ok: false, reason: 'failed' }
  }
}
