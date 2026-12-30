import { mkdir } from 'node:fs/promises'
import { posix } from 'node:path'
import type { Provider } from '@brobot2/shared'
import type { SessionHandle } from '@brobot2/runtime'
import type {
  ConfigFileResult,
  MessagePath,
  MessagePathAsk,
  MessagePathPress,
  MessagePathTarget,
  OpenMessagePathResult,
  ProviderConfigInfo,
  RevealResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import { errorMessage } from '@brobot2/runtime/wire-values'
import { readConfigFile } from '../../config-file'
import {
  THIS_COMPUTER,
  openMessagePath,
  resolveMessagePaths,
  revealMessagePath,
  type MessagePathPlace,
} from '../../message-paths'
import { realPathOf } from '../../read-text-file'
import { folderSize } from '../../../node/folder-archive'
import type { FolderCopy } from '../../remote-server/files'
import type { ServerFiles } from '../../remote-server/named-files'
import type { PersonDocuments } from '../person-documents'
import type { PreparedSendFiles } from '../send-overflow'

interface LiveLocation {
  readonly provider: Provider
  readonly cwd: string
  readonly providerHome: string
  readonly handle: Pick<SessionHandle, 'instructionSources'>
}

interface LocationDependencies {
  readonly store: Pick<SessionStore, 'find' | 'connectionOf'>
  receivedFoldersRoot?(): string
  filesOnServer?(connectionId: string, cwd: string): ServerFiles | null
  readProviderConfig(provider: Provider, providerHome: string): ProviderConfigInfo
  openPath?(path: string): Promise<string>
  revealPath?(path: string): void
  readonly messagePathPlace?: MessagePathPlace
}

/** Where a conversation's files are: its live session's places, or the ones its record names. */
export class LocationAccess {
  constructor(
    private readonly deps: LocationDependencies,
    private readonly liveSession: (sessionId: string) => LiveLocation | null | undefined,
    private readonly providerHomeFor: (
      row: Pick<ResumableSession, 'adoptedAt' | 'profileId' | 'provider' | 'sessionId'>,
    ) => string | null,
    /**
     * Whether a conversation's folders are on a server. Those are not this Mac's to look at or
     * show: a path of theirs asked of this disk would answer about a different machine's.
     */
    private readonly runsOnAServer: (sessionId: string) => boolean,
    /** Keeps files with a conversation's work, where those its agent hands over are kept. */
    private readonly keep: (
      sessionId: string,
      paths: readonly string[],
    ) => Promise<PreparedSendFiles>,
    private readonly documents: Pick<PersonDocuments, 'forThePanel'>,
    private readonly showFolder?: (sessionId: string, folder: FolderCopy) => Promise<void>,
  ) {}

  /** The files of the server a conversation runs on. */
  private filesThere(sessionId: string): ServerFiles | null {
    const connection = this.deps.store.connectionOf(sessionId)
    const cwd = this.liveSession(sessionId)?.cwd ?? this.deps.store.find(sessionId)?.cwd
    if (connection == null || !cwd) return null
    return this.deps.filesOnServer?.(connection, cwd) ?? null
  }

  /** What each text names on the conversation's server. Throws while it can't be reached. */
  private async namedThere(sessionId: string, texts: readonly string[]): Promise<MessagePath[]> {
    const files = this.filesThere(sessionId)
    const found = (await (files && this.namedOn(files, texts))) ?? []
    return texts.map((text, at): MessagePath => {
      const entry = found[at]
      if (entry == null) return { text, found: false }
      const { path: absolute, kind } = entry
      const name = posix.basename(absolute)
      return { text, found: true, absolute, name, kind, opens: false, onServer: true }
    })
  }

  private async namedOn(files: ServerFiles, texts: readonly string[]) {
    if (files.namedEntries) return files.namedEntries(texts)
    return (await files.named(texts)).map((path) =>
      path === null ? null : { path, kind: 'file' as const },
    )
  }

  /** Brings a path from the conversation's server and keeps the completed copy. */
  private async copyFromServer(sessionId: string, text: string): Promise<OpenMessagePathResult> {
    try {
      const files = this.filesThere(sessionId)
      if (files === null) return { ok: false, reason: 'gone' }
      const [entry] = await this.namedOn(files, [text])
      if (!entry) return { ok: false, reason: 'gone' }
      const { path: there, kind } = entry
      if (kind === 'folder') {
        const into = this.deps.receivedFoldersRoot?.()
        if (into === undefined || !files.bringFolder || !this.showFolder)
          return { ok: false, reason: 'failed' }
        await mkdir(into, { recursive: true, mode: 0o700 })
        await this.showFolder(sessionId, await files.bringFolder(there, into))
        return { ok: true, did: 'shown' }
      }
      const copy = await files.bring(there)
      try {
        const kept = await this.keep(sessionId, [copy.path])
        const [file] = kept.ok ? kept.files : []
        return file !== undefined && 'resource' in file
          ? { ok: true, did: 'kept', resourceId: file.resource }
          : { ok: false, reason: 'failed' }
      } finally {
        copy.release()
      }
    } catch (error) {
      return { ok: false, reason: 'failed', why: errorMessage(error) }
    }
  }

  revealPath(sessionId: string, target: SessionPathTarget): RevealResult {
    if (this.runsOnAServer(sessionId)) return { ok: false, reason: 'no-path' }
    const session = this.liveSession(sessionId) ?? this.endedPlacesOf(sessionId)
    if (!session) return { ok: false, reason: 'no-path' }
    const path = ((): string | null => {
      switch (target.of) {
        case 'cwd':
          return session.cwd
        case 'home':
          return session.providerHome
        case 'config-file':
          return (
            this.deps
              .readProviderConfig(session.provider, session.providerHome)
              .files.find((file) => file.name === target.name)?.path ?? null
          )
        case 'instruction-source':
          return session.handle?.instructionSources?.[target.index] ?? null
      }
    })()
    if (path === null || path === '') return { ok: false, reason: 'no-path' }
    if (!realPathOf(path).ok) return { ok: false, reason: 'gone' }
    this.deps.revealPath?.(path)
    return { ok: true, path }
  }

  /** The working folder a message's relative paths are read from, or `null` for none. */
  private messageFolderOf(sessionId: string | null): string | null {
    if (sessionId === null) return null
    const where = this.liveSession(sessionId) ?? this.endedPlacesOf(sessionId)
    return where?.cwd || null
  }

  /** What each path-like text in one message names now ({@link resolveMessagePaths}). */
  async resolveMessagePaths(ask: MessagePathAsk): Promise<MessagePath[]> {
    const id = ask.sessionId
    const remote = id !== null && this.runsOnAServer(id)
    const paths = remote
      ? await this.namedThere(id, ask.texts)
      : await resolveMessagePaths(
          ask.texts,
          this.messageFolderOf(id),
          this.deps.messagePathPlace ?? THIS_COMPUTER,
          { mayOpen: true },
        )
    if (!ask.includeFolderSize) return paths
    const server = remote ? this.filesThere(id) : null
    for (const [index, entry] of paths.entries()) {
      if (!entry.found || entry.kind !== 'folder') continue
      const size = remote ? server?.sizeOfFolder?.(entry.absolute) : folderSize(entry.absolute)
      const measured = await size?.catch(() => undefined)
      if (measured !== undefined) paths[index] = { ...entry, folderSize: measured }
    }
    return paths
  }

  /**
   * A press on a message's path: read in the panel where the window asks for that and it can, else
   * opened if it is a document on the allowlist, else shown.
   */
  openMessagePath(target: MessagePathPress): Promise<OpenMessagePathResult> {
    if (target.sessionId !== null && this.runsOnAServer(target.sessionId)) {
      return this.copyFromServer(target.sessionId, target.text)
    }
    return openMessagePath(
      target.text,
      this.messageFolderOf(target.sessionId),
      this.deps.messagePathPlace ?? THIS_COMPUTER,
      {
        ...(target.panel
          ? { panel: (absolute, real) => this.documents.forThePanel(absolute, real) }
          : {}),
        open: this.deps.openPath,
        reveal: this.deps.revealPath,
      },
    )
  }

  /** A message's path shown in the file manager, never opened. */
  revealMessagePath(target: MessagePathTarget): Promise<RevealResult> {
    if (target.sessionId !== null && this.runsOnAServer(target.sessionId)) {
      return Promise.resolve({ ok: false, reason: 'no-path' })
    }
    return revealMessagePath(
      target.text,
      this.messageFolderOf(target.sessionId),
      this.deps.messagePathPlace ?? THIS_COMPUTER,
      this.deps.revealPath,
    )
  }

  private endedPlacesOf(
    sessionId: string,
  ): { provider: Provider; cwd: string; providerHome: string; handle?: undefined } | null {
    const row = this.deps.store.find(sessionId)
    const providerHome = row === null ? null : this.providerHomeFor(row)
    if (row === null || providerHome === null) return null
    return { provider: row.provider, cwd: row.cwd, providerHome }
  }

  readConfigFile(sessionId: string, name: string): ConfigFileResult {
    // A file of a server's is not read through this Mac's disk, and reading it there is not built.
    if (this.runsOnAServer(sessionId)) return { ok: false, reason: 'not-readable' }
    const live = this.liveSession(sessionId)
    if (live) {
      return readConfigFile(
        this.deps.readProviderConfig(live.provider, live.providerHome).files,
        name,
      )
    }
    const row = this.deps.store.find(sessionId)
    if (row === null) return { ok: false, reason: 'no-path' }
    const home = this.providerHomeFor(row)
    if (home === null) return { ok: false, reason: 'not-readable' }
    return readConfigFile(this.deps.readProviderConfig(row.provider, home).files, name)
  }
}
