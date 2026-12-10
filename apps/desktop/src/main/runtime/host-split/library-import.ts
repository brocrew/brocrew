import {
  type AdoptionReport,
  type SkippedSessionInfo,
  type ImportedRecording,
  providerName,
  type ImportedFromHome,
  type SetStarredConversation,
  type RebuiltLedger,
  type RunningState,
  type RuntimeChangeMessage,
  type LedgerStatus,
} from '../../../shared/runtime-ipc'
import { errorMessage } from '@brobot2/runtime/wire-values'
import type { ResumableSession, SessionStore } from '../../db/session-store'
import { type DeriveOutcome, deriveLedger } from '../../archive/derive-ledger'
import type { LedgerGenerations } from '../../database/ledger-generations'
import { asyncLedgerGenerations } from '../../database/sqlite/ledger/generations'
import type { DiscoveredRowTerms, LibraryAdoption } from '../../database/library-adoption'
import { asyncLibraryAdoption } from '../../database/sqlite/ledger/library-adoption'
import type { StarredConversations } from '../../database/starred-conversations'
import { asyncStarredConversations } from '../../database/sqlite/starring'
import { DEFAULT_PROFILE_ID } from '../../profiles'
import type { Provider } from '@brobot2/shared'
import { readLines } from '../../archive/native-file'
import {
  type LibraryQuery,
  type LibraryPage,
  type LibraryEntry,
  type LibraryDeps,
  isRecordedStarred,
  readLibrary,
  readStarredLibrary,
} from '../../library/session-library'
import {
  importFromHome,
  describeOutcome,
  type HomeConversation,
} from '../../archive/import-from-home'
import type { ResolveImagePath } from '../../archive/transcript-types'
import { providerDefinitions } from '../../providers/index'
import { resolveAssetRequest } from '../../asset-protocol'
import { assetUrl } from '../../../shared/asset-url'
import { createArchiveCoordinator } from '../../archive/archive-coordinator'
import type { UserHomeDiscovery } from '../../adopt/user-homes'
import type { SessionSlot } from './session-slot'
import type { ArchivedConversations } from '../../archived-file'
import type { RuntimeHostDeps } from '../host-dependencies'

/** What LibraryImport reaches in RuntimeHost, each read only when called. */
interface LibraryImportHost {
  slots(): ReadonlyMap<string, SessionSlot>
  startupRepairs(): ReadonlySet<string>
  archived(): ArchivedConversations
  recordedTitle(recordId: string): string | null
  workRunningElsewhere(): ReadonlySet<string>
  runningStateOf(sessionId: string): RunningState
  theWorldMoved(what: RuntimeChangeMessage['what']): void
  whileBuilding<T>(sessionId: string, run: () => Promise<T>): Promise<T>
  howAFailureReads(error: unknown, readsTranscripts: boolean): string
  settleBeforeUse(owner: string): Promise<void>
  status(sessionId: string): LedgerStatus
  providerHomeFor(
    session: Pick<ResumableSession, 'adoptedAt' | 'profileId' | 'provider' | 'sessionId'>,
  ): string | null
  now(): number
}

/** Conversations brought into the Library and their records kept whole, on the one archive lane. */
export class LibraryImport {
  /** The two archive lanes and the drain, in one object (062). See `archive-coordinator.ts`. */
  private readonly archives = createArchiveCoordinator()
  /** The generations every import and rebuild builds into. */
  private readonly generations: LedgerGenerations
  /** What recording one discovered conversation writes. */
  private readonly adoption: LibraryAdoption
  /** What starring a conversation writes. */
  private readonly starring: StarredConversations

  constructor(
    private readonly deps: { readonly store: SessionStore } & Pick<
      RuntimeHostDeps,
      | 'door'
      | 'discoverSessions'
      | 'indexedDescriptions'
      | 'nativeTranscriptPath'
      | 'newSessionId'
      | 'providerHomePath'
      | 'userHomeSessions'
    >,
    private readonly host: LibraryImportHost,
  ) {
    this.generations = asyncLedgerGenerations(deps.store)
    this.adoption = asyncLibraryAdoption(deps.store)
    this.starring = asyncStarredConversations(deps.store)
  }

  async adoptSessions(): Promise<AdoptionReport> {
    const { found, skipped } = this.deps.discoverSessions()
    let adopted = 0
    let alreadyKnown = 0
    let descentsLearned = 0
    let named = 0
    const changedRecords = new Set<string>()

    const live = new Set(
      [...this.host.slots().values()]
        .flatMap((slot) => (slot.session === null ? [] : [slot.session]))
        .flatMap((session) => [
          `${session.provider}\u0000${session.handle.ref?.sessionId ?? ''}`,
          `${session.provider}\u0000cwd:${session.cwd}`,
        ]),
    )

    const terms: DiscoveredRowTerms = {
      isRunning: (session) =>
        live.has(`${session.provider}\u0000${session.sessionId}`) ||
        live.has(`${session.provider}\u0000cwd:${session.cwd}`),
      mayName: (id) => this.host.runningStateOf(id) === 'not-running',
      newId: () => this.deps.newSessionId(),
      connectionIdFor: (provider) => this.deps.door.chosen(provider).id,
    }
    for (const session of found) {
      const recorded = await this.adoption.recordDiscovered(session, terms)
      if (recorded.kind === 'known') {
        if (recorded.named) {
          named++
          changedRecords.add(recorded.id)
        }
        if (recorded.descentChanged) descentsLearned++
        if (recorded.timestampChanged || recorded.descentChanged) changedRecords.add(recorded.id)
        alreadyKnown++
        continue
      }
      if (recorded.kind === 'running') {
        alreadyKnown++
        continue
      }
      if (session.child) descentsLearned++
      adopted++
      changedRecords.add(recorded.id)
    }

    if (changedRecords.size > 0) {
      this.host.theWorldMoved('conversations')
      this.announceStarredRecordsChanged(changedRecords)
    }

    // Importing runs over EVERY recorded session, not just the ones adopted just now: a session
    // recorded before any of this existed has a provider file too, and this is the pass that
    // catches up with it.
    const imported = await this.importAll(skipped)
    return {
      found: found.length,
      adopted,
      alreadyKnown,
      imported,
      descentsLearned,
      named,
      skipped,
    }
  }

  private async importAll(skipped: SkippedSessionInfo[]): Promise<number> {
    // Refused rather than queued once the gate is shut, and reported as the nothing that it is —
    // the adopt pass has already recorded what it found, and that half stands.
    if (this.archives.backgroundClosed) return 0
    return this.archives.background((cancelled) => this.runImportAll(skipped, cancelled))
  }

  private async runImportAll(
    skipped: SkippedSessionInfo[],
    cancelled: () => boolean,
  ): Promise<number> {
    let imported = 0
    const attemptedRecords: string[] = []

    for (const session of this.deps.store.resumable()) {
      // Between sessions as well as between batches: the shutdown is about to close the database.
      if (cancelled()) break
      // A session that is open right now is still being written to, and its ledger is the
      // recording itself. Slots, not registered sessions: one still starting counts too.
      if (this.host.slots().has(session.sessionId)) continue
      // One session that cannot be read must not end the pass for all the ones after it — and
      // it is reported rather than swallowed, so "nothing happened" never hides a failure.
      try {
        const outcome = await this.importOne(session, cancelled)
        if (outcome === 'imported') imported++
        if (outcome !== 'skipped') attemptedRecords.push(session.sessionId)
        // Said in the same words the Library uses for the same outcome, and the loop ends: the
        // answer to "may I continue" does not change on the next one.
        if (outcome === 'stopped') {
          skipped.push({
            provider: session.provider,
            path: session.sessionId,
            reason: 'its transcript was not read: the app is shutting down',
          })
          break
        }
        if (outcome === 'nothing-readable') {
          skipped.push({
            provider: session.provider,
            path: session.sessionId,
            reason: 'its provider file holds no readable conversation',
          })
        }
      } catch (error) {
        console.warn(
          `runtime session ${session.sessionId} could not be imported: ${errorMessage(error)}`,
        )
        skipped.push({
          provider: session.provider,
          path: session.sessionId,
          reason: `could not be imported: ${this.host.howAFailureReads(error, true)}`,
        })
      }
    }

    if (attemptedRecords.length > 0) this.announceStarredRecordsChanged(attemptedRecords)
    return imported
  }

  private async importOne(
    session: ResumableSession,
    cancelled: () => boolean,
  ): Promise<DeriveOutcome> {
    const providerHome = this.host.providerHomeFor(session)
    // A conversation on a server keeps its transcript there; this Mac has no file to read.
    if (providerHome === null) return 'skipped'
    const path = this.deps.nativeTranscriptPath(session.provider, providerHome, session.ref)
    if (path === null) return 'skipped'
    return await this.importTranscript(session.sessionId, session.provider, path, cancelled)
  }

  async importRecordedSession(sessionId: string): Promise<ImportedRecording> {
    if (this.host.startupRepairs().has(sessionId)) await this.host.settleBeforeUse(sessionId)
    const session = this.deps.store.find(sessionId)
    if (session === null)
      return { outcome: 'unknown-session', readable: false, note: 'There is no such conversation.' }
    const readable = (): boolean => this.deps.store.ledgerStatus(sessionId).present
    if (session.adoptedAt !== null && session.profileId === null)
      return {
        outcome: 'user-home',
        readable: readable(),
        note:
          `This conversation is in ${providerName(session.provider)}'s own folder. ` +
          'Import it from the Library, which is the surface that reads those.',
      }
    if (this.archives.backgroundClosed)
      return {
        outcome: 'refused',
        readable: readable(),
        note: 'The app is shutting down, so nothing was started. The provider file is not going anywhere.',
      }

    let failure: string | null = null
    const outcome: ImportedRecording['outcome'] = await this.archives.background(
      async (cancelled) => {
        if (this.host.slots().has(sessionId) || this.host.workRunningElsewhere().has(sessionId))
          return 'in-use'
        try {
          return await this.host.whileBuilding(sessionId, () => this.importOne(session, cancelled))
        } catch (error) {
          console.warn(`runtime session ${sessionId} could not be imported: ${errorMessage(error)}`)
          failure = `it could not be imported: ${this.host.howAFailureReads(error, true)}`
          return 'failed'
        }
      },
    )
    const present = readable()
    // A derive that ran also records a failure, or clears one, which the listing draws.
    if (outcome !== 'in-use' && outcome !== 'skipped') {
      this.host.theWorldMoved('conversations')
      this.announceStarredRecordsChanged([sessionId])
    }
    return { outcome, readable: present, note: failure ?? recordingNote(outcome, present) }
  }

  private async importTranscript(
    sessionId: string,
    provider: Provider,
    path: string,
    cancelled: () => boolean,
  ): Promise<DeriveOutcome> {
    const row = this.deps.store.find(sessionId)
    const resolveImage =
      row === null
        ? undefined
        : this.imageResolver(provider, row.ref.sessionId, homeProfileOf(row), () =>
            this.host.providerHomeFor(row),
          )
    return this.host.whileBuilding(sessionId, () =>
      deriveLedger(
        this.generations,
        sessionId,
        provider,
        (from, maxLines) => readLines(path, from, maxLines),
        {
          // Only if the file names no time at all does the session's own recorded time stand in.
          fallbackAt: row?.createdAt ?? this.host.now(),
          cancelled,
          // The adopt pass derives what has no projection. A stale one is left stale — see
          // {@link rebuildLedger} for the only thing that rebuilds.
          rebuild: false,
          ...(resolveImage ? { resolveImage } : {}),
        },
      ),
    )
  }

  stopSweeping(): void {
    this.archives.rejectNewBackgroundWork()
  }

  drainArchiveWork(): Promise<void> {
    return this.archives.drain()
  }

  async listLibrary(query: LibraryQuery = {}): Promise<LibraryPage> {
    return readLibrary(this.libraryDeps(), query)
  }

  listStarredConversations(): Promise<readonly LibraryEntry[]> {
    return readStarredLibrary(this.libraryDeps(), this.deps.store.starredLibraryIds())
  }

  async setStarredConversation(said: SetStarredConversation): Promise<void> {
    if (await this.starring.starConversation(said)) this.host.theWorldMoved('starred-conversations')
  }

  hasStarredRecord(recordIds: Iterable<string>): boolean {
    const store = this.deps.store
    const starred = store.starredLibraryIds()
    if (starred.size === 0) return false
    for (const id of recordIds) {
      const row = store.recordedOne(id)
      if (row !== null && isRecordedStarred(starred, row)) return true
    }
    return false
  }

  announceStarredRecordsChanged(recordIds: Iterable<string>): void {
    if (this.hasStarredRecord(recordIds)) this.host.theWorldMoved('starred-conversations')
  }

  private libraryDeps(): LibraryDeps {
    return {
      recorded: () => this.deps.store.recorded(),
      userHomeSessions: this.deps.userHomeSessions ?? (() => ({ found: [], skipped: [] })),
      indexedDescriptions: this.deps.indexedDescriptions ?? (() => Promise.resolve(new Map())),
      archivedAt: (recordId) => this.host.archived().archivedAt(recordId),
      recordedTitle: (recordId) => this.host.recordedTitle(recordId),
    }
  }

  async importUserHomeSession(
    provider: Provider,
    providerSessionId: string,
  ): Promise<ImportedFromHome> {
    const found = (this.deps.userHomeSessions?.().found ?? []).find(
      (entry) => entry.provider === provider && entry.sessionId === providerSessionId,
    )

    if (!found) return this.noLongerInHome(provider, providerSessionId)
    const source = toHomeConversation(found)
    const read = { foundItGone: false }

    const outcome = this.archives.backgroundClosed
      ? 'stopped'
      : await this.archives.background((cancelled) =>
          importFromHome(
            {
              store: this.deps.store,
              adoption: this.adoption,
              generations: this.generations,
              newSessionId: () => this.deps.newSessionId(),
              connectionIdFor: (provider) => this.deps.door.chosen(provider).id,
              lines: (path) => (from, maxLines) => {
                try {
                  return readLines(path, from, maxLines)
                } catch (error) {
                  if ((error as NodeJS.ErrnoException).code === 'ENOENT') read.foundItGone = true
                  throw error
                }
              },
              // A `saved_path` may only be believed against the home this conversation ran in.
              resolveImage: this.imageResolver(source.provider, source.sessionId, source.profileId),
            },
            source,
            cancelled,
          ).catch((error: unknown) => {
            console.warn(
              `runtime ${provider} conversation ${providerSessionId} could not be imported: ${errorMessage(error)}`,
            )
            return 'unreadable' as const
          }),
        )

    const result = read.foundItGone
      ? this.noLongerInHome(provider, providerSessionId)
      : { outcome, ...this.readBack(provider, providerSessionId), note: describeOutcome(outcome) }
    if (result.sessionId !== null) {
      this.host.theWorldMoved('conversations')
      this.announceStarredRecordsChanged([result.sessionId])
    }
    return result
  }

  /**
   * Not a failure of the import: the conversation is simply not in the home any more. Saying
   * "import failed" for a file the provider has deleted would send someone looking for a bug.
   */
  private noLongerInHome(provider: Provider, providerSessionId: string): ImportedFromHome {
    return {
      outcome: 'missing',
      ...this.readBack(provider, providerSessionId),
      note: `It is no longer in ${providerName(provider)}'s own folder, so there is nothing left to import.`,
    }
  }

  private readBack(
    provider: Provider,
    providerSessionId: string,
  ): Pick<ImportedFromHome, 'sessionId' | 'readable'> {
    const sessionId = this.deps.store.findByProviderRef(provider, providerSessionId)
    return {
      sessionId,
      readable: sessionId !== null && this.deps.store.ledgerStatus(sessionId).present,
    }
  }

  async rebuildLedger(sessionId: string): Promise<RebuiltLedger> {
    if (this.host.startupRepairs().has(sessionId)) await this.host.settleBeforeUse(sessionId)
    const row = this.deps.store.recordedOne(sessionId)
    if (row === null) return { outcome: 'unknown-session', status: null }
    if (this.host.slots().has(sessionId) || this.host.workRunningElsewhere().has(sessionId)) {
      return { outcome: 'in-use', status: this.host.status(sessionId) }
    }
    const before = this.host.status(sessionId)
    if (before.present && before.derived === null) {
      return { outcome: 'recorded', status: before }
    }
    if (this.archives.backgroundClosed) {
      return { outcome: 'refused', status: this.host.status(sessionId) }
    }
    const withRef = this.deps.store.find(sessionId)
    const home = withRef === null ? null : this.host.providerHomeFor(withRef)
    const path =
      withRef === null || home === null
        ? null
        : this.deps.nativeTranscriptPath(row.provider, home, withRef.ref)
    if (path === null) return { outcome: 'gone', status: before }
    const resolveImage =
      row.providerSessionId === null
        ? undefined
        : this.imageResolver(row.provider, row.providerSessionId, homeProfileOf(row), () =>
            this.host.providerHomeFor(row),
          )
    const asked = {
      generation: this.deps.store.theActiveGeneration(sessionId),
      ordinal: this.deps.store.nextOrdinal(sessionId),
    }
    const ledgerMoved = () =>
      this.deps.store.theActiveGeneration(sessionId) === asked.generation &&
      this.deps.store.nextOrdinal(sessionId) !== asked.ordinal
    const outcome = await this.host.whileBuilding(sessionId, () =>
      this.archives.background((cancelled) =>
        deriveLedger(
          this.generations,
          sessionId,
          row.provider,
          (from, maxLines) => readLines(path, from, maxLines),
          {
            fallbackAt: row.createdAt,
            cancelled: () => cancelled() || this.host.slots().has(sessionId) || ledgerMoved(),
            rebuild: true,
            ...(resolveImage ? { resolveImage } : {}),
          },
        ),
      ),
    )
    if (outcome === 'imported' || outcome === 'superseded') this.host.theWorldMoved('work')
    // The listing draws the new generation, or the failure or retry a derive records.
    if (outcome !== 'skipped') {
      this.host.theWorldMoved('conversations')
      this.announceStarredRecordsChanged([sessionId])
    }
    return { outcome, status: this.host.status(sessionId) }
  }

  private imageResolver(
    provider: Provider,
    threadId: string,
    profileId: string | null,
    recordedHome?: () => string | null,
  ): ResolveImagePath | undefined {
    return providerDefinitions[provider].transcripts.imageResolver?.(
      threadId,
      () =>
        profileId === null
          ? null
          : recordedHome === undefined
            ? this.deps.providerHomePath(provider, profileId)
            : recordedHome(),
      (candidate) => {
        const asset = resolveAssetRequest(assetUrl(candidate))
        return asset?.path ?? null
      },
    )
  }
}

function recordingNote(outcome: ImportedRecording['outcome'], readable: boolean): string {
  switch (outcome) {
    case 'imported':
      return 'Its prior messages are here now.'
    case 'skipped':
      return readable
        ? 'Its messages were already here — nothing more to import.'
        : "There is nothing of this conversation in its profile's folder to import."
    case 'nothing-readable':
      return 'Its provider file holds no readable conversation.'
    case 'still-writing':
      return 'Its file is still being written. Try importing it again when it has finished.'
    case 'stopped':
      return 'The app is shutting down. Its messages will be read from its file next time.'
    case 'failed':
      return 'It could not be imported.'
    case 'superseded':
      return 'Something else imported it at the same moment. Its messages are here — from that pass, not this one.'
    case 'in-use':
      return 'It is open right now, and what it is saying is already being recorded.'
    // Composed at their own return sites, where they can say more than this function knows.
    case 'unknown-session':
    case 'refused':
    case 'user-home':
      return 'It could not be imported.'
    default: {
      const unreached: never = outcome
      return unreached
    }
  }
}

function homeProfileOf(row: { profileId: string | null; adoptedAt: number | null }): string | null {
  if (row.adoptedAt !== null && row.profileId === null) return null // the user's own home
  return row.profileId ?? DEFAULT_PROFILE_ID
}

/**
 * A conversation found in a user home, as the Library's import wants it. The captions are dropped:
 * a title is not one of the facts an import needs.
 */
function toHomeConversation(session: UserHomeDiscovery['found'][number]): HomeConversation {
  return {
    provider: session.provider,
    sessionId: session.sessionId,
    cwd: session.cwd,
    path: session.path,
    updatedAt: session.updatedAt,
    createdAt: session.createdAt,
    profileId: session.profileId,
    ...(session.child ? { child: session.child } : {}),
  }
}
