import type { Provider } from '@brobot2/shared'
import type { SessionHandle } from '@brobot2/runtime'
import type {
  ConfigFileResult,
  MessagePath,
  MessagePathAsk,
  MessagePathTarget,
  OpenMessagePathResult,
  ProviderConfigInfo,
  RevealResult,
  SessionPathTarget,
} from '../../../shared/runtime-ipc'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import { readConfigFile } from '../../config-file'
import {
  THIS_COMPUTER,
  openMessagePath,
  resolveMessagePaths,
  revealMessagePath,
  type MessagePathPlace,
} from '../../message-paths'
import { realPathOf } from '../../read-text-file'

interface LiveLocation {
  readonly provider: Provider
  readonly cwd: string
  readonly providerHome: string
  readonly handle: Pick<SessionHandle, 'instructionSources'>
}

interface LocationDependencies {
  readonly store: Pick<SessionStore, 'find'>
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
     * Whether a conversation's folders are on a server. Those are not this Mac's to look at, show
     * or open: a path of theirs asked of this disk would answer about a different machine's.
     */
    private readonly runsOnAServer: (sessionId: string) => boolean,
  ) {}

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
  resolveMessagePaths(ask: MessagePathAsk): Promise<MessagePath[]> {
    if (ask.sessionId !== null && this.runsOnAServer(ask.sessionId)) {
      return Promise.resolve(ask.texts.map((text) => ({ text, found: false as const })))
    }
    return resolveMessagePaths(
      ask.texts,
      this.messageFolderOf(ask.sessionId),
      this.deps.messagePathPlace ?? THIS_COMPUTER,
      { mayOpen: true },
    )
  }

  /** A press on a message's path: opened if it is a document on the allowlist, else shown. */
  openMessagePath(target: MessagePathTarget): Promise<OpenMessagePathResult> {
    if (target.sessionId !== null && this.runsOnAServer(target.sessionId)) {
      return Promise.resolve({ ok: false, reason: 'no-path' })
    }
    return openMessagePath(
      target.text,
      this.messageFolderOf(target.sessionId),
      this.deps.messagePathPlace ?? THIS_COMPUTER,
      { open: this.deps.openPath, reveal: this.deps.revealPath },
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
